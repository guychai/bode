// What koffi does with the information of a call: it looks into it, for V8's arguments and then what Node-API keeps beside the function. What is there is no
// matter, but it can be read. And calls inside calls, each of which has its own.
#include <node_api.h>
#include <stdint.h>

static napi_value look(napi_env env, napi_callback_info info) {
  void *volatile *words = (void *volatile *)info, *volatile *arguments = words[0], *volatile *bundle = words[1], *volatile sum = arguments[0];
  void *data; napi_value r;
  napi_get_cb_info(env, info, NULL, NULL, NULL, &data);
  napi_get_boolean(env, bundle[0] != env || bundle[1] == data, &r); (void)sum; return r;
}
/** deep(n, f): f(n) calls deep again; gives [n, what it returned] if its own arguments are still there. */
static napi_value deep(napi_env env, napi_callback_info info) {
  size_t n = 2, m = 2; napi_value a[2], b[2], me, r, list, none; uint32_t x, y;
  napi_get_cb_info(env, info, &n, a, &me, NULL); napi_get_value_uint32(env, a[0], &x);
  if (napi_call_function(env, me, a[1], 1, a, &r) != napi_ok) return NULL;
  napi_get_cb_info(env, info, &m, b, NULL, NULL); napi_get_value_uint32(env, b[0], &y);
  if (x != y) { napi_get_undefined(env, &none); return none; }
  napi_create_array(env, &list); napi_set_element(env, list, 0, b[0]); napi_set_element(env, list, 1, r); return list;
}
/** row(n, ...): all arguments, found from the first, as koffi does: the values of a call lie side by side. */
static napi_value row(napi_env env, napi_callback_info info) {
  size_t n = 1; napi_value first, list; uint32_t all;
  napi_get_cb_info(env, info, &n, &first, NULL, NULL); napi_get_value_uint32(env, first, &all); napi_create_array(env, &list);
  for (uint32_t i = 0; i < all; i++) napi_set_element(env, list, i, (napi_value)((uintptr_t)first + i * sizeof(void *)));
  return list;
}
/** Without a call there is no information. */
static napi_value wrong(napi_env env, napi_callback_info info) { napi_value r; size_t n = 0; napi_create_uint32(env, napi_get_cb_info(env, NULL, &n, NULL, NULL, NULL), &r); return r; }
NAPI_MODULE_INIT() {
  napi_property_descriptor p[] = { { "look", 0, look, 0, 0, 0, napi_default, exports }, { "deep", 0, deep, 0, 0, 0, napi_default, 0 }, { "wrong", 0, wrong, 0, 0, 0, napi_default, 0 }, { "row", 0, row, 0, 0, 0, napi_default, 0 } };
  napi_define_properties(env, exports, 4, p); return exports;
}
