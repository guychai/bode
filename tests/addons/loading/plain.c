// The same for Node-API: a function that takes its time, and throws at the end if it gets a second argument.
#include <node_api.h>
#include <stdatomic.h>
#include <stdio.h>
#include <unistd.h>

static napi_value busy(napi_env env, napi_callback_info info) {
  size_t n = 2;
  napi_value a[2], made = NULL;
  void *data = NULL;
  napi_get_cb_info(env, info, &n, a, NULL, NULL);
  napi_get_typedarray_info(env, a[0], NULL, NULL, &data, NULL, NULL);
  _Atomic int *at = data;
  *at = 1;
  while (*at != 2) usleep(1000);
  usleep(100000);
  if (n > 1) napi_throw_error(env, NULL, "thrown too late");
  napi_create_object(env, &made);
  return made;
}

// Adds one to the first number of an Int32Array; without one, to that of the array it got last, whose address it kept.
static napi_value bump(napi_env env, napi_callback_info info) {
  static _Thread_local _Atomic int *kept;
  size_t n = 1;
  napi_value a[1], out;
  void *data = NULL;
  napi_get_cb_info(env, info, &n, a, NULL, NULL);
  if (n > 0) { napi_get_typedarray_info(env, a[0], NULL, NULL, &data, NULL, NULL); kept = data; }
  napi_create_int32(env, atomic_fetch_add(kept, 1) + 1, &out);
  return out;
}

// What many addons have in C++: a static reference, which the first worker takes from the main thread, whose reference it deletes.
static napi_env had_env;
static napi_ref had;
static atomic_int times;

NAPI_MODULE_INIT() {
  napi_value f;
  napi_create_function(env, "busy", NAPI_AUTO_LENGTH, busy, NULL, &f);
  napi_value g;
  napi_create_function(env, "bump", NAPI_AUTO_LENGTH, bump, NULL, &g);
  napi_set_named_property(env, exports, "bump", g);
  int time = atomic_fetch_add(&times, 1);
  if (time == 1 && napi_delete_reference(had_env, had) != napi_ok) puts("NOT DELETED");
  if (time < 2) { had_env = env; napi_create_reference(env, f, 1, &had); }
  napi_set_named_property(env, exports, "busy", f);
  return exports;
}
