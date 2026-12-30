// uv_run() inside a call from JavaScript, as deasync does it: the loop turns within the script, or within a callback of the loop itself.
#include <node_api.h>
#include <uv.h>

static napi_value turn(napi_env env, napi_callback_info info) {
  size_t n = 1; napi_value a, r; int32_t mode; uv_loop_t *loop;
  napi_get_cb_info(env, info, &n, &a, NULL, NULL); napi_get_value_int32(env, a, &mode); napi_get_uv_event_loop(env, &loop);
  napi_create_int32(env, uv_run(loop, (uv_run_mode)mode) != 0, &r); return r;
}
NAPI_MODULE_INIT() { napi_value f; napi_create_function(env, "turn", NAPI_AUTO_LENGTH, turn, NULL, &f); return f; }
