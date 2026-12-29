// Doubles with any bits, on every way from Node-API to JavaScript.
#include <node_api.h>
#include <stdlib.h>
#include <string.h>

static double of_bits(uint32_t hi, uint32_t lo) { uint64_t b = ((uint64_t)hi << 32) | lo; double d; memcpy(&d, &b, 8); return d; }
static double read_bits(napi_env env, napi_callback_info info, napi_value *rest) {
  size_t n = 3; napi_value a[3]; uint32_t hi, lo;
  napi_get_cb_info(env, info, &n, a, NULL, NULL);
  napi_get_value_uint32(env, a[0], &hi); napi_get_value_uint32(env, a[1], &lo);
  if (rest) *rest = a[2];
  return of_bits(hi, lo);
}
/** make(hi, lo): the number with these bits. */
static napi_value make(napi_env env, napi_callback_info info) { napi_value r; napi_create_double(env, read_bits(env, info, NULL), &r); return r; }
/** call(hi, lo, f): f(the number, the number). */
static napi_value call(napi_env env, napi_callback_info info) {
  napi_value f, me, a[2], r = NULL; double d = read_bits(env, info, &f);
  napi_get_undefined(env, &me); napi_create_double(env, d, &a[0]); napi_create_double(env, d, &a[1]);
  napi_call_function(env, me, f, 2, a, &r); return r;
}
/** fill(hi, lo, target): target.x, target[0] and target[1] are the number. */
static napi_value fill(napi_env env, napi_callback_info info) {
  napi_value o, v; double d = read_bits(env, info, &o);
  napi_create_double(env, d, &v); napi_set_named_property(env, o, "x", v); napi_set_element(env, o, 0, v); napi_set_element(env, o, 1, v); return o;
}
static void drop(napi_env env, void *data, void *hint) { free(data); }
/** outside(hi, lo): memory of ours with the number four times. */
static napi_value outside(napi_env env, napi_callback_info info) {
  double d = read_bits(env, info, NULL), *m = malloc(32); napi_value r;
  for (int i = 0; i < 4; i++) m[i] = d;
  napi_create_external_arraybuffer(env, m, 32, drop, NULL, &r); return r;
}
/** date(hi, lo) */
static napi_value date(napi_env env, napi_callback_info info) { napi_value r; napi_create_date(env, read_bits(env, info, NULL), &r); return r; }

/** For node:ffi. */
double bits(uint32_t hi, uint32_t lo) { return of_bits(hi, lo); }
float bits32(uint32_t b) { float f; memcpy(&f, &b, 4); return f; }
double through(uint32_t hi, uint32_t lo, double (*f)(double)) { return f(of_bits(hi, lo)); }

NAPI_MODULE_INIT() {
  struct { const char *name; napi_callback f; } all[] = { { "make", make }, { "call", call }, { "fill", fill }, { "outside", outside }, { "date", date } };
  for (int i = 0; i < 5; i++) { napi_value f; napi_create_function(env, all[i].name, NAPI_AUTO_LENGTH, all[i].f, NULL, &f); napi_set_named_property(env, exports, all[i].name, f); }
  return exports;
}
