// The C++ API of V8 and Node in several engines: objects of C++ with and without a collector, memory that threads hold for longer than
// the engine lives, interrupts, external strings. Everything is counted, for the whole process.
#include <cppgc/allocation.h>
#include <cppgc/garbage-collected.h>
#include <cppgc/member.h>
#include <node.h>
#include <node_buffer.h>
#include <node_object_wrap.h>
#include <v8-cppgc.h>
#include <v8.h>

#include <atomic>
#include <chrono>
#include <cstring>
#include <memory>
#include <thread>
#include <vector>

using namespace v8;

namespace {
enum Kind { kEngine, kManaged, kBuffer, kStore, kText, kHook, kHeld, kKinds };
const char* const names[] = {"engines", "managed", "buffers", "stores", "texts", "hooks", "held"};
std::atomic<long> made[kKinds], gone[kKinds], wrong{0}, interrupted{0};

struct Counted {
  Kind kind;
  std::thread::id thread = std::this_thread::get_id();
  uint32_t magic = 0x5ca1ab1e;
  explicit Counted(Kind k) : kind(k) { made[k]++; }
  ~Counted() {
    if (magic != 0x5ca1ab1e || thread != std::this_thread::get_id()) wrong++;
    magic = 0;
    gone[kind]++;
  }
};

/** Which engine this thread has. */
thread_local intptr_t number = 0;

/** What an engine has of this addon, freed by a hook. */
struct Engine {
  Counted counted{kEngine};
  Isolate* isolate;
  node::Environment* env;
  Global<Function> function;
  std::vector<std::thread> threads;
  std::atomic<bool> over{false};
};

Local<String> text(Isolate* i, const char* s) { return String::NewFromUtf8(i, s).ToLocalChecked(); }
Engine* engine(const FunctionCallbackInfo<Value>& a) {
  auto* e = static_cast<Engine*>(a.Data().As<External>()->Value(kExternalPointerTypeTagDefault));
  if (e->isolate != a.GetIsolate() || e->isolate != Isolate::GetCurrent() || e->counted.thread != std::this_thread::get_id()) wrong++;
  return e;
}

class Wrapped : public node::ObjectWrap {
 public:
  explicit Wrapped(double n) : n_(n) {}
  static void New(const FunctionCallbackInfo<Value>& a) {
    auto* w = new Wrapped(a[0].As<Number>()->Value());
    w->Wrap(a.This());
    a.This()->SetInternalField(1, a[0]);
    a.GetReturnValue().Set(a.This());
  }
  static void Get(const FunctionCallbackInfo<Value>& a) {
    auto* w = ObjectWrap::Unwrap<Wrapped>(a.This());
    a.GetReturnValue().Set(w->n_ + a.This()->GetInternalField(1).As<Value>().As<Number>()->Value());
  }

 private:
  double n_;
};

class Managed : public Object::Wrappable {
 public:
  explicit Managed(Managed* next) : next_(next) {}
  static void New(const FunctionCallbackInfo<Value>& a) {
    Isolate* i = a.GetIsolate();
    Managed* next = a[0]->IsObject() ? Object::Unwrap<CppHeapPointerTag::kDefaultTag, Managed>(a.GetIsolate(), a[0].As<Object>()) : nullptr;
    auto* m = cppgc::MakeGarbageCollected<Managed>(i->GetCppHeap()->GetAllocationHandle(), next);
    node::SetCppgcReference(i, a.This(), m);
  }
  static void Length(const FunctionCallbackInfo<Value>& a) {
    double n = 0;
    for (Managed* m = Object::Unwrap<CppHeapPointerTag::kDefaultTag, Managed>(a.GetIsolate(), a[0].As<Object>()); m != nullptr; m = m->next_) n++;
    a.GetReturnValue().Set(n);
  }
  void Trace(cppgc::Visitor* v) const override { v->Trace(next_); }

 private:
  Counted counted_{kManaged};
  cppgc::Member<Managed> next_;
};

struct Text : String::ExternalOneByteStringResource {
  Counted counted{kText};
  std::string s;
  explicit Text(size_t n) : s(n, 'x') {}
  const char* data() const override { return s.data(); }
  size_t length() const override { return s.size(); }
};

void Buffer(const FunctionCallbackInfo<Value>& a) {
  engine(a);
  size_t n = 1000;
  char* bytes = new char[n];
  memset(bytes, a[0].As<Int32>()->Value(), n);
  Local<Object> b;
  if (node::Buffer::New(a.GetIsolate(), bytes, n, [](char* data, void* hint) { delete[] data; delete static_cast<Counted*>(hint); }, new Counted(kBuffer)).ToLocal(&b)) a.GetReturnValue().Set(b);
}
/** An ArrayBuffer over memory of ours: its deleter may run on any thread. */
void Store(const FunctionCallbackInfo<Value>& a) {
  engine(a);
  made[kStore]++;
  auto store = ArrayBuffer::NewBackingStore(new char[500](), 500, [](void* data, size_t, void*) { delete[] static_cast<char*>(data); gone[kStore]++; }, nullptr);
  a.GetReturnValue().Set(ArrayBuffer::New(a.GetIsolate(), std::move(store)));
}
/** (buffer, ms): a thread keeps the memory for a while and writes to it, whatever becomes of the buffer and of its engine. */
void Hold(const FunctionCallbackInfo<Value>& a) {
  engine(a);
  std::shared_ptr<BackingStore> store = a[0]->IsSharedArrayBuffer() ? a[0].As<SharedArrayBuffer>()->GetBackingStore() : a[0].As<ArrayBuffer>()->GetBackingStore();
  int ms = a[1].As<Int32>()->Value();
  made[kHeld]++;
  std::thread([store = std::move(store), ms]() mutable {
    auto* bytes = static_cast<unsigned char*>(store->Data());
    size_t n = store->ByteLength();
    for (int k = 0; k < ms * 2; k++) {
      for (size_t i = 0; i < n; i++) if (bytes[i] != 7) { wrong++; break; }
      memset(bytes, 7, n);
      std::this_thread::sleep_for(std::chrono::microseconds(500));
    }
    store.reset();
    gone[kHeld]++;
  }).detach();
}
void Texts(const FunctionCallbackInfo<Value>& a) {
  engine(a);
  Local<String> s;
  auto* t = new Text(50 + a[0].As<Int32>()->Value());
  if (String::NewExternalOneByte(a.GetIsolate(), t).ToLocal(&s)) a.GetReturnValue().Set(s); else delete t;
}
void Listen(const FunctionCallbackInfo<Value>& a) { auto* e = engine(a); e->function.Reset(a.GetIsolate(), a[0].As<Function>()); }
/** Calls the function so many times, or until that fails. */
void Call(const FunctionCallbackInfo<Value>& a) {
  auto* e = engine(a);
  Isolate* i = a.GetIsolate();
  int n = 0;
  for (; n < a[0].As<Int32>()->Value(); n++) {
    HandleScope scope(i);
    Local<Value> arg = Number::New(i, n);
    if (node::MakeCallback(i, i->GetCurrentContext()->Global(), e->function.Get(i), 1, &arg, {0, 0}).IsEmpty()) break;
  }
  engine(a);
  a.GetReturnValue().Set(n);
}
/** A thread that interrupts this one again and again, until the engine ends. */
void Interrupts(const FunctionCallbackInfo<Value>& a) {
  auto* e = engine(a);
  e->threads.emplace_back([e, own = number] {
    while (!e->over) {
      node::RequestInterrupt(e->env, [](void* data) {
        // (one may come when the hook has freed `e`)
        if (reinterpret_cast<intptr_t>(data) != number) wrong++;
        interrupted++;
      }, reinterpret_cast<void*>(own));
      std::this_thread::sleep_for(std::chrono::microseconds(300));
    }
  });
}

void State(const FunctionCallbackInfo<Value>& a) {
  Isolate* i = a.GetIsolate();
  Local<Context> c = i->GetCurrentContext();
  Local<Object> o = Object::New(i);
  for (int k = 0; k < kKinds; k++) {
    Local<Value> pair[] = {Number::New(i, made[k]), Number::New(i, gone[k])};
    o->Set(c, text(i, names[k]), Array::New(i, pair, 2)).Check();
  }
  o->Set(c, text(i, "wrong"), Number::New(i, wrong)).Check();
  o->Set(c, text(i, "interrupted"), Boolean::New(i, interrupted > 0)).Check();
  a.GetReturnValue().Set(o);
}

struct AsyncHook { Counted counted{kHook}; node::AsyncCleanupHookHandle handle{nullptr}; };
}  // namespace

NODE_MODULE_INIT(/* exports, module, context */) {
  Isolate* i = Isolate::GetCurrent();
  static std::atomic<intptr_t> engines{0};
  number = ++engines;
  auto* e = new Engine{.isolate = i, .env = node::GetCurrentEnvironment(context)};
  node::AddEnvironmentCleanupHook(i, [](void* data) {
    auto* e = static_cast<Engine*>(data);
    e->over = true;
    for (auto& t : e->threads) t.join();
    e->function.Reset();
    delete e;
  }, e);
  auto* h = new AsyncHook;
  h->handle = node::AddEnvironmentCleanupHook(i, [](void* data, void (*done)(void*), void* arg) {
    delete static_cast<AsyncHook*>(data);
    done(arg);
  }, h);
  Local<External> data = External::New(i, e, kExternalPointerTypeTagDefault);
  auto define = [&](const char* name, FunctionCallback f) {
    exports->Set(context, text(i, name), FunctionTemplate::New(i, f, data)->GetFunction(context).ToLocalChecked()).Check();
  };
  define("buffer", Buffer); define("store", Store); define("hold", Hold); define("text", Texts); define("listen", Listen);
  define("call", Call); define("interrupts", Interrupts); define("state", State); define("length", Managed::Length);
  Local<FunctionTemplate> w = FunctionTemplate::New(i, Wrapped::New, data);
  w->SetClassName(text(i, "Wrapped"));
  w->InstanceTemplate()->SetInternalFieldCount(2);
  w->PrototypeTemplate()->Set(i, "get", FunctionTemplate::New(i, Wrapped::Get));
  exports->Set(context, text(i, "Wrapped"), w->GetFunction(context).ToLocalChecked()).Check();
  Local<FunctionTemplate> m = FunctionTemplate::New(i, Managed::New, data);
  exports->Set(context, text(i, "Managed"), m->GetFunction(context).ToLocalChecked()).Check();
}
