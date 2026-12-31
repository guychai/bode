// What profilers do that see more than V8 tells: they read the frame of AsyncLocalStorage from memory, put a handler of theirs before V8's for SIGPROF,
// and are called when the heap is nearly full. (@datadog/pprof does all three.)
#include <node.h>
#include <node_buffer.h>
#include <v8-profiler.h>
#include <signal.h>
#include <atomic>
#include <cstdio>
#include <cstring>
#include <vector>

using namespace v8;
namespace v8 { namespace base { struct TimeTicks { static int64_t Now(); }; } }

// ---- the frame: a map, whose table is at a place that has not changed for years

using Word = uintptr_t;
static bool small(Word w) { return (w & 0xFFFFFFFF) == 0; }
static int number(Word w) { return static_cast<int>(static_cast<intptr_t>(w) >> 32); }

/** The word that the map at `map` has for the key, by all chains; 0 if there is none. The structure is checked as strictly as anybody would. */
static Word look(Word map, Word key) {
  const Word *table = reinterpret_cast<Word *>(reinterpret_cast<Word *>(map - 1)[3] - 1);
  for (int i = 1; i < 5; i++) if (!small(table[i])) return 0;
  const int length = number(table[1]), entries = number(table[2]) + number(table[3]), buckets = number(table[4]);
  if (buckets <= 0 || (buckets & (buckets - 1)) != 0 || entries > buckets * 2 || length < 3 + buckets + 6 * buckets) return 0;
  const Word *heads = table + 5, *data = heads + buckets;
  for (int b = 0; b < buckets; b++) {
    int steps = 0;
    for (int e = small(heads[b]) ? number(heads[b]) : -1; e >= 0 && e < entries && steps++ < entries; e = small(data[e * 3 + 2]) ? number(data[e * 3 + 2]) : -1) {
      if (data[e * 3] == key) return data[e * 3 + 1];
    }
  }
  return 0;
}

// (never destroyed: that would be after the isolate)
static Global<Object> &key = *new Global<Object>();
static Word frame(Isolate *isolate) { return *reinterpret_cast<Word *>(reinterpret_cast<uint64_t>(isolate) + internal::Internals::kContinuationPreservedEmbedderDataOffset); }

/** Gives the object that is the key, an AsyncLocalStorage. */
static void SetKey(const FunctionCallbackInfo<Value> &args) { key.Reset(args.GetIsolate(), args[0].As<Object>()); }
/** Whether the frame is a map, and that of the API is the same as the one in memory. */
static void Frame(const FunctionCallbackInfo<Value> &args) {
  Isolate *isolate = args.GetIsolate();
  Local<Value> data = isolate->GetContinuationPreservedEmbedderData();
  const bool same = reinterpret_cast<Value *>(reinterpret_cast<uint64_t>(isolate) + internal::Internals::kContinuationPreservedEmbedderDataOffset)->IsMap() == data->IsMap();
  char text[80];
  snprintf(text, sizeof text, "%s %s", data->IsMap() ? "map" : data->IsUndefined() ? "undefined" : "other", same ? "same" : "DIFFERENT");
  args.GetReturnValue().Set(String::NewFromUtf8(isolate, text).ToLocalChecked());
}
/** What the frame in memory has for the key: one of our objects, whose first field tells a number. */
static int64_t read(Isolate *isolate) {
  const Word map = frame(isolate);
  if ((map & 1) == 0 || !reinterpret_cast<Value *>(const_cast<Word *>(&map))->IsMap()) return -1;
  const Word found = look(map, **reinterpret_cast<Word **>(&key));
  if ((found & 1) == 0) return -2;
  auto *value = reinterpret_cast<Value *>(const_cast<Word *>(&found));
  if (!value->IsObject() || reinterpret_cast<Object *>(value)->InternalFieldCount() < 1) return -3;
  return reinterpret_cast<int64_t>(reinterpret_cast<Object *>(value)->GetAlignedPointerFromInternalField(0, kEmbedderDataTypeTagDefault)) >> 4;
}
static void Read(const FunctionCallbackInfo<Value> &args) { args.GetReturnValue().Set(static_cast<double>(read(args.GetIsolate()))); }
/** Puts an object with a number into the map itself. */
static void Put(const FunctionCallbackInfo<Value> &args) {
  Isolate *isolate = args.GetIsolate();
  Local<Context> context = isolate->GetCurrentContext();
  Local<Value> data = isolate->GetContinuationPreservedEmbedderData();
  if (!data->IsMap()) return;
  if (args[0]->IsUndefined()) { data.As<Map>()->Delete(context, key.Get(isolate)).Check(); return; }
  Local<ObjectTemplate> shape = ObjectTemplate::New(isolate);
  shape->SetInternalFieldCount(1);
  Local<Object> o = shape->NewInstance(context).ToLocalChecked();
  o->SetAlignedPointerInInternalField(0, reinterpret_cast<void *>(args[0].As<Integer>()->Value() << 4), kEmbedderDataTypeTagDefault);
  data.As<Map>()->Set(context, key.Get(isolate), o).ToLocalChecked();
}

// ---- samples

struct Seen { int64_t from, to, value; double id; };
static Seen seen[4096];
static std::atomic<int> count{0}, refused{0};
static std::atomic<bool> refuse{false};
static struct sigaction before;
static CpuProfiler *profiler;
static ProfilerId running;

/** Whether there is place for a handle without memory: V8 has blocks of 1022. */
static bool has_room(Isolate *isolate) {
  auto *data = reinterpret_cast<internal::HandleScopeData *>(reinterpret_cast<char *>(isolate) + internal::Internals::kIsolateHandleScopeDataOffset);
  return data->limit - data->next >= 1 && data->limit - data->next <= 1022;
}
static void handler(int sig, siginfo_t *info, void *context) {
  if (refuse) { refused++; return; }
  Seen s;
  s.from = base::TimeTicks::Now();
  before.sa_sigaction(sig, info, context);
  s.to = base::TimeTicks::Now();
  Isolate *isolate = Isolate::GetCurrent();
  s.value = read(isolate);
  s.id = -1;
  if (has_room(isolate)) {
    HandleScope scope(isolate);
    Local<Context> entered = isolate->GetEnteredOrMicrotaskContext();
    if (!entered.IsEmpty()) s.id = node::AsyncHooksGetExecutionAsyncId(entered);
  }
  const int i = count.load();
  if (i < 4096) { seen[i] = s; count = i + 1; }
}
static bool ours() {
  struct sigaction now;
  sigaction(SIGPROF, nullptr, &now);
  return now.sa_handler != SIG_DFL && now.sa_handler != SIG_IGN;
}
/** A handler of V8 is there while a profile is taken, and it runs before the time of the sample is over. */
static void Start(const FunctionCallbackInfo<Value> &args) {
  Isolate *isolate = args.GetIsolate();
  const bool none = !ours();
  profiler = CpuProfiler::New(isolate);
  profiler->SetSamplingInterval(1000);
  running = profiler->Start(CpuProfilingOptions(kLeafNodeLineNumbers, 100000)).id;
  count = 0; refused = 0; refuse = args[0]->IsTrue();
  const bool there = ours();
  struct sigaction sa;
  memset(&sa, 0, sizeof sa);
  sa.sa_sigaction = handler;
  sa.sa_flags = SA_RESTART | SA_SIGINFO | SA_ONSTACK;
  sigaction(SIGPROF, &sa, &before);
  args.GetReturnValue().Set(none && there);
}
static void Count(const FunctionCallbackInfo<Value> &args) { args.GetReturnValue().Set(count.load() + refused.load()); }
/** [samples that lie within a call of the handler, others, calls of it, numbers and ids that it read] */
static void Stop(const FunctionCallbackInfo<Value> &args) {
  Isolate *isolate = args.GetIsolate();
  Local<Context> context = isolate->GetCurrentContext();
  CpuProfile *p = profiler->Stop(running);
  sigaction(SIGPROF, &before, nullptr);
  int within = 0, calls = count.load();
  for (int i = 0; i < p->GetSamplesCount(); i++) {
    const int64_t t = p->GetSampleTimestamp(i);
    for (int j = 0; j < calls; j++) if (t >= seen[j].from && t <= seen[j].to) { within++; break; }
  }
  Local<Array> out = Array::New(isolate), values = Array::New(isolate);
  for (int j = 0; j < calls; j++) {
    Local<Array> one = Array::New(isolate);
    one->Set(context, 0, Number::New(isolate, static_cast<double>(seen[j].value))).Check();
    one->Set(context, 1, Number::New(isolate, seen[j].id)).Check();
    values->Set(context, j, one).Check();
  }
  out->Set(context, 0, Number::New(isolate, within)).Check();
  out->Set(context, 1, Number::New(isolate, p->GetSamplesCount())).Check();
  out->Set(context, 2, Number::New(isolate, calls)).Check();
  out->Set(context, 3, values).Check();
  p->Delete();
  profiler->Dispose();
  args.GetReturnValue().Set(out);
}

// ---- the limit of the heap

static int asked, most;
static size_t first;
static Global<Function> &told = *new Global<Function>();
static void interrupt(Isolate *isolate, void *) {
  HandleScope scope(isolate);
  Local<Context> context = isolate->GetCurrentContext();
  Local<Value> args[] = { Number::New(isolate, asked) };
  told.Get(isolate)->Call(context, Undefined(isolate), 1, args).ToLocalChecked();
}
static size_t nearly(void *data, size_t now, size_t initial) {
  auto *isolate = static_cast<Isolate *>(data);
  if (++asked == 1) first = now;
  HeapStatistics heap;
  isolate->GetHeapStatistics(&heap);
  printf("nearly full %d: %s, %s, %s\n", asked, initial == first ? "the first limit" : "ANOTHER FIRST", now >= first ? "not less" : "LESS", heap.heap_size_limit() > now ? "young ones besides" : "NONE");
  fflush(stdout);
  isolate->RequestInterrupt(interrupt, nullptr);
  if (asked == most) isolate->RemoveNearHeapLimitCallback(nearly, 0);
  return now + (20 << 20);
}
/** (how often it gives more, function) */
static void Watch(const FunctionCallbackInfo<Value> &args) {
  Isolate *isolate = args.GetIsolate();
  most = args[0].As<Int32>()->Value();
  told.Reset(isolate, args[1].As<Function>());
  isolate->AddNearHeapLimitCallback(nearly, isolate);
  if (args[2]->IsTrue()) isolate->AutomaticallyRestoreInitialHeapLimit(0.5);
}
static void Limit(const FunctionCallbackInfo<Value> &args) {
  HeapStatistics heap;
  args.GetIsolate()->GetHeapStatistics(&heap);
  args.GetReturnValue().Set(static_cast<double>(heap.heap_size_limit()));
}

// ---- memory that only the addon knows of

/** Buffers over an address without any bytes know it all the same. */
static void Empty(const FunctionCallbackInfo<Value> &args) {
  Isolate *isolate = args.GetIsolate();
  static char none;
  Local<Object> b = node::Buffer::New(isolate, &none, 0, [](char *, void *) {}, nullptr).ToLocalChecked();
  Local<ArrayBuffer> a = ArrayBuffer::New(isolate, ArrayBuffer::NewBackingStore(&none, 0, [](void *, size_t, void *) {}, nullptr));
  args.GetReturnValue().Set(node::Buffer::Data(b) == &none && b.As<Uint8Array>()->Buffer()->Data() == &none && a->Data() == &none && a->GetBackingStore()->Data() == &none &&
    ArrayBuffer::NewBackingStore(isolate, 0)->Data() == nullptr);
}

static int64_t reported;
/** An object that says it has so many bytes, until it is collected (re2 does that). */
struct Heavy { Global<Object> object; int64_t bytes; };
static void Make(const FunctionCallbackInfo<Value> &args) {
  Isolate *isolate = args.GetIsolate();
  auto *h = new Heavy{Global<Object>(isolate, Object::New(isolate)), args[0].As<Integer>()->Value()};
  isolate->AdjustAmountOfExternalAllocatedMemory(h->bytes);
  reported += h->bytes;
  args.GetReturnValue().Set(h->object.Get(isolate));
  h->object.SetWeak(h, [](const WeakCallbackInfo<Heavy> &info) {
    Heavy *h = info.GetParameter();
    h->object.Reset();
    info.SetSecondPassCallback([](const WeakCallbackInfo<Heavy> &info) {
      Heavy *h = info.GetParameter();
      info.GetIsolate()->AdjustAmountOfExternalAllocatedMemory(-h->bytes);
      reported -= h->bytes;
      delete h;
    });
  }, WeakCallbackType::kParameter);
}
static void Reported(const FunctionCallbackInfo<Value> &args) { args.GetReturnValue().Set(static_cast<double>(reported)); }

NODE_MODULE_INIT() {
  NODE_SET_METHOD(exports, "setKey", SetKey);
  NODE_SET_METHOD(exports, "frame", Frame);
  NODE_SET_METHOD(exports, "read", Read);
  NODE_SET_METHOD(exports, "put", Put);
  NODE_SET_METHOD(exports, "start", Start);
  NODE_SET_METHOD(exports, "count", Count);
  NODE_SET_METHOD(exports, "stop", Stop);
  NODE_SET_METHOD(exports, "watch", Watch);
  NODE_SET_METHOD(exports, "limit", Limit);
  NODE_SET_METHOD(exports, "make", Make);
  NODE_SET_METHOD(exports, "reported", Reported);
  NODE_SET_METHOD(exports, "empty", Empty);
}
