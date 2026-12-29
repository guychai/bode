// An addon with functions that nobody has, which loads as long as it does not call them; with functions for V8's fast calls; and with one
// that takes its time.
#include <node.h>
#include <v8-fast-api-calls.h>
#include <v8.h>

#include <chrono>
#include <thread>

using namespace v8;

namespace v8 {
// as headers of another version declare it
struct Elsewhere { static int Nobody(Isolate*); };
}  // namespace v8
extern "C" int nobody_has_this(int);

namespace {
double Sum(Local<Object>, double a, double b) { return a + b; }
void SlowSum(const FunctionCallbackInfo<Value>& a) {
  a.GetReturnValue().Set(Sum(a.This(), a[0].As<Number>()->Value(), a[1].As<Number>()->Value()));
}
const CFunction fast = CFunction::Make(Sum);

/** What the description of the function says. */
void Described(const FunctionCallbackInfo<Value>& a) {
  Isolate* i = a.GetIsolate();
  const CFunctionInfo* f = fast.GetTypeInfo();
  Local<Value> all[] = {
      Boolean::New(i, fast.GetAddress() == reinterpret_cast<const void*>(Sum)), Integer::New(i, static_cast<int>(f->ReturnInfo().GetType())),
      Integer::New(i, f->ArgumentCount()), Integer::New(i, static_cast<int>(f->ArgumentInfo(0).GetType())),
      Integer::New(i, static_cast<int>(f->ArgumentInfo(2).GetType())), Integer::New(i, static_cast<int>(f->GetInt64Representation())),
  };
  a.GetReturnValue().Set(Array::New(i, all, 6));
}

void Missing(const FunctionCallbackInfo<Value>& a) {
  if (a[0]->IsTrue()) a.GetReturnValue().Set(nobody_has_this(1));
  if (a[1]->IsTrue()) a.GetReturnValue().Set(Elsewhere::Nobody(a.GetIsolate()));
}

/** Writes to a shared Int32Array that it runs, and is busy until it finds a 2 there, and a while longer. */
void Busy(const FunctionCallbackInfo<Value>& a) {
  auto* at = static_cast<std::atomic<int32_t>*>(a[0].As<Int32Array>()->Buffer()->Data());
  *at = 1;
  while (*at != 2) std::this_thread::sleep_for(std::chrono::milliseconds(1));
  std::this_thread::sleep_for(std::chrono::milliseconds(100));
  if (a.Length() > 1) a.GetIsolate()->ThrowException(String::NewFromUtf8Literal(a.GetIsolate(), "thrown too late"));
}
}  // namespace

NODE_MODULE_INIT(/* exports, module, context */) {
  Isolate* i = Isolate::GetCurrent();
  auto define = [&](const char* name, FunctionCallback f, const CFunction* c = nullptr) {
    Local<FunctionTemplate> t = FunctionTemplate::New(i, f, {}, {}, 0, ConstructorBehavior::kThrow, SideEffectType::kHasSideEffect, c);
    exports->Set(context, String::NewFromUtf8(i, name).ToLocalChecked(), t->GetFunction(context).ToLocalChecked()).Check();
  };
  define("sum", SlowSum, &fast); define("described", Described); define("missing", Missing); define("busy", Busy);
}
