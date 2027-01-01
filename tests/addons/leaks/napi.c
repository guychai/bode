// Things that an addon makes and drops with Node-API, one of a kind in each call. Nothing here keeps anything: what stays is the engine's.
#define NAPI_VERSION 10
#include <node_api.h>
#include <pthread.h>
#include <stdatomic.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

/** What was made and what a finalizer, or whatever else ends it, has let go of. */
static atomic_long made, gone;
static void *thing(void) { atomic_fetch_add(&made, 1); return malloc(64); }
static void over(void *data) { atomic_fetch_add(&gone, 1); free(data); }
static void finalize(napi_env env, void *data, void *hint) { over(data); }
static void check(napi_env env, napi_status s, const char *what) { if (s != napi_ok) { fprintf(stderr, "%s: %d\n", what, s); abort(); } }
#define DO(f, ...) check(env, f(env, __VA_ARGS__), #f)
#define KIND(name) static napi_value name(napi_env env, napi_callback_info info)
#define ARG napi_value arg; size_t argc = 1; check(env, napi_get_cb_info(env, info, &argc, &arg, NULL, NULL), "arguments")
static napi_value object(napi_env env) { napi_value o; DO(napi_create_object, &o); return o; }
static napi_value text(napi_env env, const char *s) { napi_value v; DO(napi_create_string_utf8, s, NAPI_AUTO_LENGTH, &v); return v; }

KIND(wrap) { DO(napi_wrap, object(env), thing(), finalize, NULL, NULL); return NULL; }
/** With a reference, which may only go when the finalizer runs. */
typedef struct Held { napi_ref r; } Held;
static void finalize_held(napi_env env, void *data, void *hint) { DO(napi_delete_reference, ((Held *)data)->r); over(data); }
KIND(wrapWithReference) { Held *h = thing(); DO(napi_wrap, object(env), h, finalize_held, NULL, &h->r); return NULL; }
KIND(wrapTakenBack) { napi_value o = object(env); void *data; DO(napi_wrap, o, thing(), finalize, NULL, NULL); DO(napi_remove_wrap, o, &data); over(data); return NULL; }
KIND(strongReference) { napi_ref r; uint32_t n; DO(napi_create_reference, object(env), 1, &r); DO(napi_reference_ref, r, &n); DO(napi_reference_unref, r, &n); DO(napi_delete_reference, r); return NULL; }
KIND(weakReference) { napi_ref r; DO(napi_create_reference, object(env), 0, &r); DO(napi_delete_reference, r); return NULL; }
KIND(referenceToText) { napi_ref r; DO(napi_create_reference, text(env, "a text with a reference"), 1, &r); DO(napi_delete_reference, r); return NULL; }
KIND(finalizer) { DO(napi_add_finalizer, object(env), thing(), finalize, NULL, NULL); return NULL; }
KIND(finalizerWithReference) { Held *h = thing(); DO(napi_add_finalizer, object(env), h, finalize_held, NULL, &h->r); return NULL; }
KIND(external) { napi_value v; DO(napi_create_external, thing(), finalize, NULL, &v); return NULL; }
KIND(externalArrayBuffer) { napi_value v; DO(napi_create_external_arraybuffer, thing(), 64, finalize, NULL, &v); return NULL; }
KIND(externalBuffer) { napi_value v; DO(napi_create_external_buffer, 64, thing(), finalize, NULL, &v); return NULL; }
KIND(externalBufferDetached) { napi_value v; DO(napi_create_external_arraybuffer, thing(), 64, finalize, NULL, &v); DO(napi_detach_arraybuffer, v); return NULL; }
KIND(buffers) { napi_value v; void *data; DO(napi_create_buffer, 300, &data, &v); DO(napi_create_buffer_copy, 300, data, NULL, &v); DO(napi_create_arraybuffer, 300, &data, &v); return NULL; }
KIND(views) { napi_value b, v; void *data; DO(napi_create_arraybuffer, 64, &data, &b); DO(napi_create_typedarray, napi_int32_array, 16, b, 0, &v); DO(napi_create_dataview, 64, b, 0, &v); return NULL; }
KIND(externalText) { napi_value v; bool copied; char *s = malloc(64); memset(s, 'x', 64); atomic_fetch_add(&made, 1); DO(node_api_create_external_string_latin1, s, 64, finalize, NULL, &v, &copied); return NULL; }
KIND(texts) {
  static _Atomic int n; char s[80]; napi_value v; size_t length; char16_t wide[4] = { 0x20ac, 'a', 'b', 'c' };
  snprintf(s, sizeof s, "a text that was not there before %d", atomic_fetch_add(&n, 1));
  v = text(env, s); DO(napi_get_value_string_utf8, v, s, sizeof s, &length); DO(napi_create_string_utf16, wide, 4, &v); return NULL;
}
KIND(propertyKeys) {
  static _Atomic int n; char s[40]; napi_value k, o = object(env);
  snprintf(s, sizeof s, "key%d", atomic_fetch_add(&n, 1));
  DO(node_api_create_property_key_utf8, s, NAPI_AUTO_LENGTH, &k); DO(napi_set_property, o, k, k); DO(napi_set_named_property, o, s, k); return NULL;
}
KIND(symbols) { napi_value v; DO(napi_create_symbol, text(env, "a symbol"), &v); DO(napi_set_property, object(env), v, v); return NULL; }
KIND(numbers) { napi_value v; const uint64_t words[4] = { 1, 2, 3, 4 }; DO(napi_create_bigint_words, 0, 4, words, &v); DO(napi_create_date, 1e12, &v); DO(napi_create_double, 1.5, &v); return NULL; }
KIND(tags) { static const napi_type_tag tag = { 1, 2 }; napi_value o = object(env); bool is; DO(napi_type_tag_object, o, &tag); DO(napi_check_object_type_tag, o, &tag, &is); return NULL; }
KIND(scopes) {
  for (int i = 0; i < 10; i++) {
    napi_handle_scope s; napi_escapable_handle_scope e; napi_value v;
    DO(napi_open_handle_scope, &s); for (int j = 0; j < 100; j++) DO(napi_create_double, j + 0.5, &v);
    DO(napi_open_escapable_handle_scope, &e); DO(napi_escape_handle, e, object(env), &v); DO(napi_close_escapable_handle_scope, e); DO(napi_close_handle_scope, s);
  }
  return NULL;
}
KIND(manyHandles) { napi_value v; for (int i = 0; i < 5000; i++) DO(napi_create_double, i + 0.5, &v); return NULL; }
static napi_value nothing(napi_env env, napi_callback_info info) { return NULL; }
KIND(functions) { napi_value f, r; void *data = thing(); DO(napi_create_function, "f", NAPI_AUTO_LENGTH, nothing, data, &f); DO(napi_add_finalizer, f, data, finalize, NULL, NULL); DO(napi_call_function, f, f, 0, NULL, &r); return NULL; }
KIND(classes) {
  napi_value c, o; void *data = &made;
  const napi_property_descriptor all[] = { { "a", NULL, nothing, NULL, NULL, NULL, napi_default_method, data }, { "b", NULL, NULL, nothing, nothing, NULL, napi_default, data }, { "c", NULL, nothing, NULL, NULL, NULL, napi_static, data } };
  DO(napi_define_class, "C", NAPI_AUTO_LENGTH, nothing, data, 3, all, &c); DO(napi_new_instance, c, 0, NULL, &o); return NULL;
}
KIND(accessors) { const napi_property_descriptor all[] = { { "a", NULL, NULL, nothing, nothing, NULL, napi_configurable, NULL }, { "b", NULL, nothing, NULL, NULL, NULL, napi_default, NULL } }; DO(napi_define_properties, object(env), 2, all); return NULL; }
KIND(errors) { napi_value e; bool is; DO(napi_throw_error, "CODE", "an error"); DO(napi_is_exception_pending, &is); DO(napi_get_and_clear_last_exception, &e); return NULL; }
KIND(promises) { napi_deferred d; napi_value p; DO(napi_create_promise, &d, &p); DO(napi_resolve_deferred, d, object(env)); return NULL; }
KIND(scripts) { napi_value v; DO(napi_run_script, text(env, "({ a: [1, 2, 3], f() { return this; } }).f()"), &v); return NULL; }
KIND(callbacks) {
  ARG; napi_async_context c; napi_callback_scope s; napi_value r, o = object(env);
  DO(napi_async_init, o, text(env, "leaks"), &c); DO(napi_open_callback_scope, o, c, &s); DO(napi_close_callback_scope, s); DO(napi_make_callback, c, o, arg, 0, NULL, &r); DO(napi_async_destroy, c); return NULL;
}
static void hook(void *data) {}
KIND(hooks) { void *data = thing(); DO(napi_add_env_cleanup_hook, hook, data); DO(napi_remove_env_cleanup_hook, hook, data); over(data); return NULL; }
static void async_hook(napi_async_cleanup_hook_handle h, void *data) { napi_remove_async_cleanup_hook(h); }
KIND(asyncHooks) { napi_async_cleanup_hook_handle h; DO(napi_add_async_cleanup_hook, async_hook, NULL, &h); if (napi_remove_async_cleanup_hook(h) != napi_ok) abort(); return NULL; }

typedef struct Work { napi_async_work work; napi_ref f; } Work;
static void runs(napi_env env, void *data) {}
static void done(napi_env env, napi_status status, void *data) {
  Work *w = data; napi_value f, r;
  DO(napi_get_reference_value, w->f, &f); DO(napi_delete_reference, w->f); DO(napi_delete_async_work, w->work); over(w); DO(napi_call_function, f, f, 0, NULL, &r);
}
KIND(asyncWork) { ARG; Work *w = thing(); DO(napi_create_reference, arg, 1, &w->f); DO(napi_create_async_work, NULL, text(env, "leaks"), runs, done, w, &w->work); DO(napi_queue_async_work, w->work); return NULL; }
KIND(asyncWorkUnused) { napi_async_work w; DO(napi_create_async_work, NULL, text(env, "leaks"), runs, done, NULL, &w); DO(napi_delete_async_work, w); return NULL; }

static void called(napi_env env, napi_value f, void *context, void *data) { napi_value r; if (env != NULL && f != NULL) DO(napi_call_function, f, f, 0, NULL, &r); over(data); }
KIND(threadSafeFunction) {
  ARG; napi_threadsafe_function f;
  DO(napi_create_threadsafe_function, arg, object(env), text(env, "leaks"), 0, 1, thing(), finalize, NULL, called, &f);
  for (int i = 0; i < 3; i++) if (napi_call_threadsafe_function(f, thing(), napi_tsfn_nonblocking) != napi_ok) abort();
  if (napi_release_threadsafe_function(f, napi_tsfn_release) != napi_ok) abort();
  return NULL;
}
static void *caller(void *f) { if (napi_call_threadsafe_function(f, thing(), napi_tsfn_blocking) != napi_ok) abort(); napi_release_threadsafe_function(f, napi_tsfn_release); return NULL; }
KIND(threadSafeFunctionOfThread) {
  ARG; napi_threadsafe_function f; pthread_t t;
  DO(napi_create_threadsafe_function, arg, NULL, text(env, "leaks"), 0, 1, thing(), finalize, NULL, called, &f);
  if (pthread_create(&t, NULL, caller, f) != 0) abort();
  pthread_join(t, NULL); return NULL;
}
KIND(count) { napi_value pair, n; DO(napi_create_array, &pair); DO(napi_create_double, (double)atomic_load(&made), &n); DO(napi_set_element, pair, 0, n); DO(napi_create_double, (double)atomic_load(&gone), &n); DO(napi_set_element, pair, 1, n); return pair; }

NAPI_MODULE_INIT() {
#define NAMED(f) { #f, NULL, f, NULL, NULL, NULL, napi_enumerable, NULL }
  static const napi_property_descriptor all[] = { NAMED(wrap), NAMED(wrapWithReference), NAMED(wrapTakenBack), NAMED(strongReference), NAMED(weakReference), NAMED(referenceToText), NAMED(finalizer), NAMED(finalizerWithReference),
    NAMED(external), NAMED(externalArrayBuffer), NAMED(externalBuffer), NAMED(externalBufferDetached), NAMED(buffers), NAMED(views), NAMED(externalText), NAMED(texts), NAMED(propertyKeys), NAMED(symbols), NAMED(numbers), NAMED(tags),
    NAMED(scopes), NAMED(manyHandles), NAMED(functions), NAMED(classes), NAMED(accessors), NAMED(errors), NAMED(promises), NAMED(scripts), NAMED(callbacks), NAMED(hooks), NAMED(asyncHooks), NAMED(asyncWork), NAMED(asyncWorkUnused),
    NAMED(threadSafeFunction), NAMED(threadSafeFunctionOfThread), NAMED(count) };
  DO(napi_define_properties, exports, sizeof all / sizeof *all, all);
  return exports;
}
