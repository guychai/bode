// libuv and cleanup hooks in several engines: what hooks may do, the order of the end, and a loop for each.
#define NAPI_VERSION 9
#include <node_api.h>
#include <stdatomic.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <uv.h>

static atomic_int engines;

typedef struct State {
  napi_env env;
  char log[2048];
  uv_async_t *async;
  uv_timer_t *timer;
  uv_thread_t thread;
  napi_async_cleanup_hook_handle hook;
  uv_work_t work;
  uv_check_t check;
  napi_threadsafe_function function;
  const char *closed; // (another thread wakes the loop at the same time)
  int ticks;
} State;
static void note(State *s, const char *what) { strncat(s->log, what, sizeof s->log - strlen(s->log) - 2); strcat(s->log, " "); }

static void freed(uv_handle_t *h) { note(h->data, uv_handle_type_name(uv_handle_get_type(h))); free(h); }
static void finish(State *s) { note(s, "finished"); napi_remove_async_cleanup_hook(s->hook); }
static void timer_closed(uv_handle_t *h) { State *s = h->data; note(s, "timer-closed"); free(h); finish(s); }
static void ticked(uv_timer_t *t) {
  State *s = t->data;
  if (++s->ticks < 3) return;
  note(s, "ticked");
  uv_timer_stop(t);
  uv_close((uv_handle_t *)t, timer_closed);
}
static void work_runs(uv_work_t *w) { uv_sleep(2); }
static void work_done(uv_work_t *w, int status) {
  State *s = w->data;
  note(s, status == 0 ? "worked" : "failed");
  s->timer = malloc(sizeof *s->timer);
  uv_loop_t *loop;
  napi_get_uv_event_loop(s->env, &loop);
  uv_timer_init(loop, s->timer);
  s->timer->data = s;
  uv_timer_start(s->timer, ticked, 1, 1);
}
static void awake(uv_async_t *a) {
  State *s = a->data;
  note(s, "awake");
  uv_thread_join(&s->thread);
  uv_close((uv_handle_t *)a, freed);
  uv_loop_t *loop;
  napi_get_uv_event_loop(s->env, &loop);
  s->work.data = s;
  uv_queue_work(loop, &s->work, work_runs, work_done);
}
static void thread_main(void *data) { uv_sleep(1); uv_async_send(((State *)data)->async); }
static void async_hook(napi_async_cleanup_hook_handle handle, void *data) {
  State *s = data;
  note(s, "async-hook");
  s->async->data = s;
  uv_ref((uv_handle_t *)s->async); // a loop with nothing to wait for does not wait
  uv_thread_create(&s->thread, thread_main, s);
}
static void hook(void *data) { State *s = data; note(s, "hook"); }
/** Threadsafe functions are closed when all hooks have run, as those may still use them. */
static void called(napi_env env, napi_value f, void *context, void *data) {}
static void function_gone(napi_env env, void *data, void *hint) { State *s = data; s->closed = strstr(s->log, " hook ") ? "function" : "FUNCTION-TOO-EARLY"; }
static void calls_it(void *data) { State *s = data; note(s, napi_acquire_threadsafe_function(s->function) == napi_ok ? "acquired" : "closing"); }
/** Memory of a thread is new for each worker. */
static _Thread_local int loaded;
static void second(void *data) {
  State *s = data;
  note(s, "second");
  // the program may not run any more
  napi_value global, name, result;
  napi_env env = s->env;
  napi_handle_scope scope;
  napi_open_handle_scope(env, &scope);
  napi_get_global(env, &global);
  napi_status got = napi_create_string_utf8(env, "nothing", NAPI_AUTO_LENGTH, &name);
  note(s, got == napi_ok ? "string" : "no-string");
  napi_value script;
  napi_create_string_utf8(env, "console.log('NO')", NAPI_AUTO_LENGTH, &script);
  got = napi_run_script(env, script, &result);
  note(s, got == napi_ok ? "SCRIPT" : got == napi_pending_exception ? "pending" : got == napi_cannot_run_js ? "cannot" : "error");
  napi_close_handle_scope(env, scope);
}
static void gone(napi_env env, void *data, void *hint) {
  State *s = data;
  note(s, "gone");
  note(s, s->closed ? s->closed : "FUNCTION-LEFT");
  printf("%s\n", s->log);
  fflush(stdout);
  free(s);
}

static napi_value number(napi_env env, napi_callback_info info) { napi_value v; napi_create_int32(env, atomic_load(&engines), &v); return v; }
/** Whether this loop is another one than the loop whose address is given, and its address. */
static napi_value loop_of(napi_env env, napi_callback_info info) {
  uv_loop_t *loop;
  napi_get_uv_event_loop(env, &loop);
  napi_value v;
  napi_create_bigint_uint64(env, (uint64_t)(uintptr_t)loop, &v);
  return v;
}

NAPI_MODULE_INIT() {
  State *s = calloc(1, sizeof *s);
  s->env = env;
  atomic_fetch_add(&engines, 1);
  napi_set_instance_data(env, s, gone, NULL);
  uv_loop_t *loop;
  napi_get_uv_event_loop(env, &loop);
  s->async = malloc(sizeof *s->async);
  uv_async_init(loop, s->async, awake);
  uv_unref((uv_handle_t *)s->async);
  napi_add_env_cleanup_hook(env, hook, s);
  napi_add_async_cleanup_hook(env, async_hook, s, &s->hook);
  napi_value name;
  napi_create_string_utf8(env, "function", NAPI_AUTO_LENGTH, &name);
  napi_add_env_cleanup_hook(env, calls_it, s);
  napi_create_threadsafe_function(env, NULL, NULL, name, 0, 1, s, function_gone, s, called, &s->function);
  napi_unref_threadsafe_function(env, s->function);
  if (loaded++ > 0) note(s, "OLD-THREAD");
  napi_add_env_cleanup_hook(env, second, s);
  napi_value fn;
  napi_create_function(env, "number", NAPI_AUTO_LENGTH, number, NULL, &fn);
  napi_set_named_property(env, exports, "number", fn);
  napi_create_function(env, "loop", NAPI_AUTO_LENGTH, loop_of, NULL, &fn);
  napi_set_named_property(env, exports, "loop", fn);
  return exports;
}
