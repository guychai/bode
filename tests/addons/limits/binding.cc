#include <node.h>
using namespace v8;
// call(f, ...): calls f; many(n): makes so many handles in one scope
// (a program decides how many there are)
static void Call(const FunctionCallbackInfo<Value>& a) { Local<Context> c = a.GetIsolate()->GetCurrentContext(); Local<Value> r; if (a[0].As<Function>()->Call(c, c->Global(), 0, nullptr).ToLocal(&r)) a.GetReturnValue().Set(r); }
static void Many(const FunctionCallbackInfo<Value>& a) {
  Isolate* i = a.GetIsolate(); Local<Context> c = i->GetCurrentContext(); double n = a[0]->NumberValue(c).FromJust(), sum = 0;
  for (double k = 0; k < n; k++) sum += Integer::New(i, 7).As<Integer>()->Value();
  a.GetReturnValue().Set(sum);
}
NODE_MODULE_INIT() { NODE_SET_METHOD(exports, "call", Call); NODE_SET_METHOD(exports, "many", Many); }
