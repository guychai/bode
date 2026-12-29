// The same by V8's own interface.
#include <node.h>
#include <cstring>

static double of_bits(const v8::FunctionCallbackInfo<v8::Value>& a) {
  uint64_t b = (static_cast<uint64_t>(a[0].As<v8::Uint32>()->Value()) << 32) | a[1].As<v8::Uint32>()->Value();
  double d; memcpy(&d, &b, 8); return d;
}
static void Make(const v8::FunctionCallbackInfo<v8::Value>& a) { a.GetReturnValue().Set(v8::Number::New(a.GetIsolate(), of_bits(a))); }
static void Plain(const v8::FunctionCallbackInfo<v8::Value>& a) { a.GetReturnValue().Set(of_bits(a)); }
static void Init(v8::Local<v8::Object> exports) { NODE_SET_METHOD(exports, "make", Make); NODE_SET_METHOD(exports, "plain", Plain); }
NODE_MODULE(NODE_GYP_MODULE_NAME, Init)
