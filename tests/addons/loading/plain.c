// The same for Node-API: a function that takes its time.
#include <node_api.h>
#include <stdatomic.h>
#include <unistd.h>

static napi_value busy(napi_env env, napi_callback_info info) {
  size_t n = 1;
  napi_value a, made = NULL;
  void *data = NULL;
  napi_get_cb_info(env, info, &n, &a, NULL, NULL);
  napi_get_typedarray_info(env, a, NULL, NULL, &data, NULL, NULL);
  _Atomic int *at = data;
  *at = 1;
  while (*at != 2) usleep(1000);
  usleep(100000);
  napi_create_object(env, &made);
  return made;
}

NAPI_MODULE_INIT() {
  napi_value f;
  napi_create_function(env, "busy", NAPI_AUTO_LENGTH, busy, NULL, &f);
  napi_set_named_property(env, exports, "busy", f);
  return exports;
}
