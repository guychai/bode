// The same with V8's own functions.
#include <node.h>
#include <stdio.h>
using namespace v8;

static void Info(const FunctionCallbackInfo<Value>& a) {
  auto b = a[0].As<ArrayBuffer>();
  char text[200];
  snprintf(text, sizeof text, "immutable %d detachable %d detached %d length %d most %d resizable %d", b->IsImmutable(), b->IsDetachable(), b->WasDetached(),
           (int)b->ByteLength(), (int)b->MaxByteLength(), b->IsResizableByUserJavaScript());
  static_cast<char*>(b->Data())[1] = 5;
  a.GetReturnValue().Set(String::NewFromUtf8(a.GetIsolate(), text).ToLocalChecked());
}
static void Detach(const FunctionCallbackInfo<Value>& a) {
  auto done = a[0].As<ArrayBuffer>()->Detach(Local<Value>());
  if (!done.IsNothing()) a.GetReturnValue().Set((int)done.FromJust());
}
static void SetKey(const FunctionCallbackInfo<Value>& a) {
  auto b = a[0].As<ArrayBuffer>();
  b->SetDetachKey(String::NewFromUtf8Literal(a.GetIsolate(), "key"));
  a.GetReturnValue().Set((int)b->IsDetachable() * 10 + b->IsImmutable());
}
static void SetElement(const FunctionCallbackInfo<Value>& a) {
  auto done = a[0].As<Object>()->Set(a.GetIsolate()->GetCurrentContext(), 0, Integer::New(a.GetIsolate(), 9));
  a.GetReturnValue().Set(done.IsNothing() ? -1 : (int)done.FromJust());
}
static void Copy(const FunctionCallbackInfo<Value>& a) {
  char to[4] = {};
  size_t n = a[0].As<ArrayBufferView>()->CopyContents(to, sizeof to);
  a.GetReturnValue().Set((int)n * 100 + to[2]);
}
static void View(const FunctionCallbackInfo<Value>& a) { a.GetReturnValue().Set(Uint8Array::New(a[0].As<ArrayBuffer>(), 1, 3)); }

NODE_MODULE_INIT() {
  NODE_SET_METHOD(exports, "info", Info);
  NODE_SET_METHOD(exports, "detach", Detach);
  NODE_SET_METHOD(exports, "setKey", SetKey);
  NODE_SET_METHOD(exports, "setElementDirectly", SetElement);
  NODE_SET_METHOD(exports, "copy", Copy);
  NODE_SET_METHOD(exports, "view", View);
}
