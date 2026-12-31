// A thread of the pool that calls JavaScript again and again: it leaves what it wants in a queue, wakes the loop and waits. What it hands over lies on its
// own stack, and it counts the handle in and out itself (ffi-napi does all that).
#define NAPI_VERSION 9
#include <node_api.h>
#include <stdlib.h>
#include <string.h>
#include <uv.h>

typedef struct Call { const char *word; char *answer; uv_mutex_t mutex; uv_cond_t cond; struct Call *next; } Call;
static uv_async_t async;
static uv_mutex_t mutex;
static Call *first, *last;
static napi_ref function;
static napi_env env_of;

// ref-napi does not know how much there is at an address, so it says 1 GB, and it has only one buffer for each address at a time: it keeps a weak reference to
// it, and a count of the finalizers that are to come.
#define LONG 0x3fffffff
typedef struct Known { char *at; napi_ref buffer; int finalizers; struct Known *next; } Known;
static Known *known;
static int most, made;
static Known **find(char *at) { Known **k = &known; while (*k != NULL && (*k)->at != at) k = &(*k)->next; return k; }
static void finalized(napi_env env, void *at, void *hint) {
  Known **k = find(at), *it = *k;
  if (it == NULL) abort();
  if (--it->finalizers > 0) return;
  napi_delete_reference(env, it->buffer);
  *k = it->next;
  free(it);
}
static napi_value wrapped(napi_env env, void *at) {
  Known **k = find(at);
  napi_value found = NULL, buffer;
  if (*k != NULL) napi_get_reference_value(env, (*k)->buffer, &found);
  if (found != NULL) return found;
  made++;
  if (napi_create_external_buffer(env, LONG, at, finalized, NULL, &buffer) != napi_ok) abort();
  k = find(at);
  if (*k == NULL) { *k = calloc(1, sizeof **k); (*k)->at = at; } else napi_delete_reference(env, (*k)->buffer);
  napi_create_reference(env, buffer, 0, &(*k)->buffer);
  if (++(*k)->finalizers > most) most = (*k)->finalizers;
  return buffer;
}
static int large;

static void answers(Call *c) {
  napi_env env = env_of;
  napi_handle_scope scope;
  napi_open_handle_scope(env, &scope);
  napi_value f, self, args[2], result;
  napi_get_reference_value(env, function, &f);
  napi_create_object(env, &self);
  if (large) { args[0] = wrapped(env, &c->answer); args[1] = wrapped(env, &c->word); }
  else {
    napi_create_external_buffer(env, sizeof c->answer, &c->answer, NULL, NULL, &args[0]);
    napi_create_external_buffer(env, sizeof c->word, &c->word, NULL, NULL, &args[1]);
  }
  if (napi_make_callback(env, NULL, self, f, 2, args, &result) != napi_ok) abort();
  napi_close_handle_scope(env, scope);
}
static void awake(uv_async_t *a) {
  uv_mutex_lock(&mutex);
  while (first != NULL) {
    Call *c = first;
    first = c->next;
    answers(c);
    uv_mutex_lock(&c->mutex);
    uv_cond_signal(&c->cond);
    uv_mutex_unlock(&c->mutex);
  }
  uv_mutex_unlock(&mutex);
}
static const char *call(const char *word) {
  uv_ref((uv_handle_t *)&async);
  Call c;
  c.word = word; c.answer = NULL; c.next = NULL;
  uv_mutex_init(&c.mutex);
  uv_mutex_lock(&c.mutex);
  uv_cond_init(&c.cond);
  uv_mutex_lock(&mutex);
  if (first == NULL) first = &c; else last->next = &c;
  last = &c;
  uv_mutex_unlock(&mutex);
  uv_async_send(&async);
  uv_cond_wait(&c.cond, &c.mutex);
  uv_mutex_unlock(&c.mutex);
  uv_cond_destroy(&c.cond);
  uv_mutex_destroy(&c.mutex);
  uv_unref((uv_handle_t *)&async);
  return c.answer;
}

static void play(uv_work_t *w) { long n = 0; while (strcmp(call("ping"), "pong") == 0) n++; w->data = (void *)n; }
static void played(uv_work_t *w, int status) {
  napi_env env = env_of;
  napi_handle_scope scope;
  napi_open_handle_scope(env, &scope);
  napi_value global, name, f, n, result;
  napi_get_global(env, &global);
  napi_create_string_utf8(env, "played", NAPI_AUTO_LENGTH, &name);
  napi_get_property(env, global, name, &f);
  napi_create_int64(env, (long)w->data, &n);
  napi_make_callback(env, NULL, global, f, 1, &n, &result);
  napi_close_handle_scope(env, scope);
  free(w);
}
static char pong[] = "pong", end[] = "end";
/** The addresses of the two answers. */
static napi_value addresses(napi_env env, napi_callback_info info) {
  static char *both[2];
  both[0] = pong; both[1] = end;
  napi_value b;
  napi_create_buffer_copy(env, sizeof both, both, NULL, &b);
  return b;
}
static napi_value start(napi_env env, napi_callback_info info) {
  size_t argc = 2;
  napi_value args[2], f;
  napi_get_cb_info(env, info, &argc, args, NULL, NULL);
  f = args[0];
  bool is;
  napi_get_value_bool(env, args[1], &is);
  large = is;
  if (function != NULL) napi_delete_reference(env, function);
  napi_create_reference(env, f, 1, &function);
  uv_loop_t *loop;
  napi_get_uv_event_loop(env, &loop);
  uv_queue_work(loop, calloc(1, sizeof(uv_work_t)), play, played);
  return NULL;
}

// Buffers over an address without any bytes: ref-napi has functions so.
static int none, gone;
static void ended(napi_env env, void *at, void *hint) { if (at == &none) gone++; }
static bool is_there(napi_env env, napi_value v) {
  void *at = NULL;
  size_t n = 1;
  bool view;
  napi_is_typedarray(env, v, &view);
  if (view) napi_get_buffer_info(env, v, &at, &n); else napi_get_arraybuffer_info(env, v, &at, &n);
  return at == &none && n == 0;
}
static napi_value empty(napi_env env, napi_callback_info info) {
  napi_value v;
  bool there;
  if (napi_create_external_buffer(env, 0, &none, ended, NULL, &v) != napi_ok) abort();
  there = is_there(env, v);
  if (napi_create_external_arraybuffer(env, &none, 0, ended, NULL, &v) != napi_ok) abort();
  there = there && is_there(env, v);
  napi_get_boolean(env, there, &v);
  return v;
}
static napi_value ends(napi_env env, napi_callback_info info) { napi_value v; napi_create_int32(env, gone, &v); return v; }
/** (buffer): whether it is over that address and has nothing */
static napi_value there(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value v;
  napi_get_cb_info(env, info, &argc, &v, NULL, NULL);
  napi_get_boolean(env, is_there(env, v), &v);
  return v;
}
static napi_value over(napi_env env, napi_callback_info info) { napi_value v; napi_create_external_buffer(env, 0, &none, NULL, NULL, &v); return v; }

NAPI_MODULE_INIT() {
  env_of = env;
  uv_loop_t *loop;
  napi_get_uv_event_loop(env, &loop);
  uv_mutex_init(&mutex);
  uv_async_init(loop, &async, awake);
  uv_unref((uv_handle_t *)&async);
  napi_value f;
  napi_create_function(env, "start", NAPI_AUTO_LENGTH, start, NULL, &f); napi_set_named_property(env, exports, "start", f);
  napi_create_function(env, "addresses", NAPI_AUTO_LENGTH, addresses, NULL, &f); napi_set_named_property(env, exports, "addresses", f);
  napi_create_function(env, "empty", NAPI_AUTO_LENGTH, empty, NULL, &f); napi_set_named_property(env, exports, "empty", f);
  napi_create_function(env, "ends", NAPI_AUTO_LENGTH, ends, NULL, &f); napi_set_named_property(env, exports, "ends", f);
  napi_create_function(env, "there", NAPI_AUTO_LENGTH, there, NULL, &f); napi_set_named_property(env, exports, "there", f);
  napi_create_function(env, "over", NAPI_AUTO_LENGTH, over, NULL, &f); napi_set_named_property(env, exports, "over", f);
  return exports;
}
