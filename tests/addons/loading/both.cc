// An addon for Node-API that uses V8's C++ API too, and takes a napi_value for a Local and the other way round, as they are the same in Node.
#include <node_api.h>
#include <v8.h>

#include <cstring>

using namespace v8;

namespace {
Local<Value> ToV8(napi_value v) { Local<Value> l; memcpy(static_cast<void*>(&l), &v, sizeof v); return l; }
napi_value FromV8(Local<Value> l) { napi_value v; memcpy(&v, static_cast<void*>(&l), sizeof v); return v; }

void Twice(const FunctionCallbackInfo<Value>& a) {
  a.GetReturnValue().Set(a[0]->NumberValue(a.GetIsolate()->GetCurrentContext()).FromJust() * 2);
}

/** (object): puts a function of V8 on an object of Node-API, and gives the function through Node-API. */
napi_value Put(napi_env env, napi_callback_info info) {
  size_t n = 1;
  napi_value a[1], out;
  napi_get_cb_info(env, info, &n, a, nullptr, nullptr);
  Isolate* i = Isolate::GetCurrent();
  Local<Context> context = i->GetCurrentContext();
  Local<Object> o = ToV8(a[0]).As<Object>();
  o->Set(context, String::NewFromUtf8Literal(i, "twice"), FunctionTemplate::New(i, Twice)->GetFunction(context).ToLocalChecked()).Check();
  napi_get_named_property(env, a[0], "twice", &out);
  return out;
}

/** (values...): an array with what V8's inline functions say of each, and the value itself. */
napi_value Look(napi_env env, napi_callback_info info) {
  size_t n = 16;
  napi_value a[16], list;
  napi_get_cb_info(env, info, &n, a, nullptr, nullptr);
  Isolate* i = Isolate::GetCurrent();
  napi_create_array(env, &list);
  for (size_t k = 0; k < n; k++) {
    Local<Value> v = ToV8(a[k]);
    int said = (v->IsUndefined() ? 1 : 0) | (v->IsNull() ? 2 : 0) | (v->IsTrue() ? 4 : 0) | (v->IsFalse() ? 8 : 0) | (v->IsString() ? 16 : 0) | (v->IsNumber() ? 32 : 0) |
               (v->IsObject() ? 64 : 0) | (v->IsInt32() ? 128 : 0);
    napi_set_element(env, list, k * 2, FromV8(Integer::New(i, said)));
    napi_set_element(env, list, k * 2 + 1, FromV8(v));
  }
  // a Local is returned as it is
  return FromV8(ToV8(list));
}

/** (times): makes many values in scopes of both kinds, one of which escapes. */
napi_value Many(napi_env env, napi_callback_info info) {
  size_t n = 1;
  napi_value a[1], last = nullptr;
  int32_t times = 0;
  napi_get_cb_info(env, info, &n, a, nullptr, nullptr);
  napi_get_value_int32(env, a[0], &times);
  Isolate* i = Isolate::GetCurrent();
  Local<Context> context = i->GetCurrentContext();
  napi_escapable_handle_scope outer;
  napi_open_escapable_handle_scope(env, &outer);
  double sum = 0;
  for (int32_t k = 0; k < times; k++) {
    napi_handle_scope scope;
    napi_open_handle_scope(env, &scope);
    {
      HandleScope inner(i);
      napi_value o, v;
      napi_create_object(env, &o);
      napi_create_double(env, k + 0.5, &v);
      ToV8(o).As<Object>()->Set(context, String::NewFromUtf8Literal(i, "value"), ToV8(v)).Check();
      napi_get_named_property(env, o, "value", &v);
      sum += ToV8(v).As<Number>()->Value();
    }
    napi_close_handle_scope(env, scope);
  }
  napi_value made;
  napi_create_double(env, sum, &made);
  napi_escape_handle(env, outer, made, &last);
  napi_close_escapable_handle_scope(env, outer);
  return FromV8(Number::New(i, ToV8(last).As<Number>()->Value()));
}

/** (function, value): calls it with a Local; what it throws goes on. */
napi_value Call(napi_env env, napi_callback_info info) {
  size_t n = 2;
  napi_value a[2], out = nullptr;
  napi_get_cb_info(env, info, &n, a, nullptr, nullptr);
  napi_value arg = FromV8(Local<Value>::New(Isolate::GetCurrent(), ToV8(a[1])));
  napi_call_function(env, a[0], a[0], 1, &arg, &out);
  return out;
}
}  // namespace

NAPI_MODULE_INIT() {
  auto define = [&](const char* name, napi_callback f) {
    napi_value v;
    napi_create_function(env, name, NAPI_AUTO_LENGTH, f, nullptr, &v);
    napi_set_named_property(env, exports, name, v);
  };
  define("put", Put); define("look", Look); define("many", Many); define("call", Call);
  return exports;
}
