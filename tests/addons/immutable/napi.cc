// What Node-API tells and does of an immutable ArrayBuffer. Each function writes to the memory that it gets.
#include <node_api.h>
#include <stdio.h>
#include <string.h>

static napi_value argument(napi_env env, napi_callback_info info) {
  size_t n = 1;
  napi_value v;
  napi_get_cb_info(env, info, &n, &v, nullptr, nullptr);
  return v;
}
static napi_value say(napi_env env, napi_status status, int x) {
  char text[64];
  bool pending = false;
  napi_is_exception_pending(env, &pending);
  snprintf(text, sizeof text, "status %d, %d, exception %d", status, x, pending);
  napi_value v;
  napi_create_string_utf8(env, text, NAPI_AUTO_LENGTH, &v);
  return v;
}
static napi_value wrote(napi_env env, napi_status status, void* data, size_t n, char value) {
  if (status == napi_ok && n > 0) memset(data, value, 1);
  return say(env, status, (int)n);
}
static napi_value BufferInfo(napi_env env, napi_callback_info info) {
  void* data = nullptr;
  size_t n = 0;
  napi_status status = napi_get_arraybuffer_info(env, argument(env, info), &data, &n);
  return wrote(env, status, data, n, 1);
}
static napi_value TypedInfo(napi_env env, napi_callback_info info) {
  void* data = nullptr;
  size_t n = 0, offset;
  napi_typedarray_type type;
  napi_value buffer;
  napi_status status = napi_get_typedarray_info(env, argument(env, info), &type, &n, &data, &buffer, &offset);
  return wrote(env, status, data, n, 2);
}
static napi_value NodeBufferInfo(napi_env env, napi_callback_info info) {
  void* data = nullptr;
  size_t n = 0;
  napi_status status = napi_get_buffer_info(env, argument(env, info), &data, &n);
  return wrote(env, status, data, n, 3);
}
static napi_value IsBuffer(napi_env env, napi_callback_info info) {
  bool yes = false;
  napi_status status = napi_is_arraybuffer(env, argument(env, info), &yes);
  return say(env, status, yes);
}
static napi_value IsDetached(napi_env env, napi_callback_info info) {
  bool yes = false;
  napi_status status = napi_is_detached_arraybuffer(env, argument(env, info), &yes);
  return say(env, status, yes);
}
static napi_value SetElement(napi_env env, napi_callback_info info) {
  napi_value nine;
  napi_create_int32(env, 9, &nine);
  napi_status status = napi_set_element(env, argument(env, info), 0, nine);
  return say(env, status, 0);
}

NAPI_MODULE_INIT() {
  napi_property_descriptor all[] = {
    { "bufferInfo", nullptr, BufferInfo, nullptr, nullptr, nullptr, napi_enumerable, nullptr },
    { "typedInfo", nullptr, TypedInfo, nullptr, nullptr, nullptr, napi_enumerable, nullptr },
    { "nodeBufferInfo", nullptr, NodeBufferInfo, nullptr, nullptr, nullptr, napi_enumerable, nullptr },
    { "isBuffer", nullptr, IsBuffer, nullptr, nullptr, nullptr, napi_enumerable, nullptr },
    { "isDetached", nullptr, IsDetached, nullptr, nullptr, nullptr, napi_enumerable, nullptr },
    { "setElement", nullptr, SetElement, nullptr, nullptr, nullptr, napi_enumerable, nullptr },
  };
  napi_define_properties(env, exports, sizeof all / sizeof all[0], all);
  return exports;
}
