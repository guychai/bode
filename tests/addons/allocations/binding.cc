// Profiles of allocations as an addon reads them: right from the memory of v8::AllocationProfile, whose layout is in the headers.
#include <node.h>
#include <v8-profiler.h>
#include <set>
#include <utility>

using namespace v8;
using Node = AllocationProfile::Node;
using Info = const FunctionCallbackInfo<Value> &;

/** start(bytes between samples, depth) */
static void Start(Info args) {
  Isolate *isolate = args.GetIsolate();
  args.GetReturnValue().Set(isolate->GetHeapProfiler()->StartSamplingHeapProfiler(args[0].As<Integer>()->Value(), static_cast<int>(args[1].As<Integer>()->Value())));
}
static void Stop(Info args) { args.GetIsolate()->GetHeapProfiler()->StopSamplingHeapProfiler(); }

static void set(Local<Context> context, Local<Object> o, const char *name, Local<Value> v) { o->Set(context, String::NewFromUtf8(Isolate::GetCurrent(), name).ToLocalChecked(), v).Check(); }

/** The sizes that each node has. (How often is an estimate in V8, rounded on its own for nodes and samples, of which there may be fewer, or a few more: V8 can collect
    in between, and makes objects itself while it makes the profile.) */
using Sizes = std::set<std::pair<uint32_t, size_t>>;
static Local<Object> describe(Local<Context> context, const Node *n, Sizes &sizes, std::set<uint32_t> &ids, bool &sound) {
  Isolate *isolate = Isolate::GetCurrent();
  Local<Object> o = Object::New(isolate);
  Local<Array> children = Array::New(isolate);
  if (!ids.insert(n->node_id).second) sound = false;
  double size = 0;
  for (const auto &a : n->allocations) { sizes.insert({n->node_id, a.size}); size += static_cast<double>(a.size) * a.count; if (a.count == 0) sound = false; }
  set(context, o, "name", n->name); set(context, o, "file", n->script_name); set(context, o, "script", Number::New(isolate, n->script_id));
  set(context, o, "line", Number::New(isolate, n->line_number)); set(context, o, "column", Number::New(isolate, n->column_number)); set(context, o, "size", Number::New(isolate, size));
  uint32_t i = 0;
  for (const Node *c : n->children) children->Set(context, i++, describe(context, c, sizes, ids, sound)).Check();
  set(context, o, "children", children);
  return o;
}
/** [tree, whether each sample is in its node too, how many samples], or undefined without a profile. */
static void Tree(Info args) {
  Isolate *isolate = args.GetIsolate();
  Local<Context> context = isolate->GetCurrentContext();
  AllocationProfile *p = isolate->GetHeapProfiler()->GetAllocationProfile();
  if (p == nullptr) return;
  Sizes sizes;
  std::set<uint32_t> ids;
  std::set<uint64_t> numbers;
  bool sound = true;
  Local<Object> tree = describe(context, p->GetRootNode(), sizes, ids, sound);
  int strays = 0;
  for (const auto &s : p->GetSamples()) {
    if (ids.count(s.node_id) == 0 || sizes.count({s.node_id, s.size}) == 0) strays++;
    if (s.count == 0 || !numbers.insert(s.sample_id).second) sound = false;
  }
  Local<Value> all[] = {tree, Boolean::New(isolate, sound && strays < 5), Number::New(isolate, static_cast<double>(p->GetSamples().size()))};
  delete p;
  args.GetReturnValue().Set(Array::New(isolate, all, 3));
}
/** Only makes one, calls the function while it is there, and drops it. */
static void Make(Info args) {
  Isolate *isolate = args.GetIsolate();
  AllocationProfile *p = isolate->GetHeapProfiler()->GetAllocationProfile();
  args[0].As<Function>()->Call(isolate->GetCurrentContext(), Undefined(isolate), 0, nullptr).ToLocalChecked();
  delete p;
}

NODE_MODULE_INIT() {
  NODE_SET_METHOD(exports, "start", Start);
  NODE_SET_METHOD(exports, "stop", Stop);
  NODE_SET_METHOD(exports, "tree", Tree);
  NODE_SET_METHOD(exports, "make", Make);
}
