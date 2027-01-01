// Loops that an addon makes for itself, and processes: in them and in the loop of the thread.
#define NAPI_VERSION 9
#include <node_api.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <uv.h>

static const char *name_of(int error) { return error == 0 ? "ok" : uv_err_name(error); }
static void say(const char *what, long n) { printf("%s %ld\n", what, n); fflush(stdout); }
static void closed(uv_handle_t *h) { printf("closed %s\n", uv_handle_type_name(h->type)); fflush(stdout); }

// ---- timers, idle handles, threads

static int idles;
static void ticked(uv_timer_t *t) { say("timer", (long)(size_t)t->data); }
static void repeated(uv_timer_t *t) { say("again", (long)(size_t)t->data); t->data = (void *)((size_t)t->data + 1); if ((size_t)t->data == 3) uv_close((uv_handle_t *)t, closed); }
static uv_timer_t b, c;
static void idled(uv_idle_t *h) {
  if (++idles < 5) return;
  say("idle", idles);
  uv_idle_stop(h);
  uv_timer_start(&b, ticked, 2, 0);
  uv_timer_start(&c, repeated, 4, 4);
}
static void stops(uv_timer_t *t) { say("stops", 0); uv_stop(t->loop); }
static void awake(uv_async_t *a) { say("awake", (long)(size_t)a->data); uv_close((uv_handle_t *)a, closed); }
static void sends(void *a) { uv_sleep(5); uv_async_send(a); }
static void counts(uv_handle_t *h, void *n) { ++*(int *)n; if (!uv_is_closing(h)) uv_close(h, closed); }

static uv_async_t outer; // of the thread's loop
static napi_value timers(napi_env env, napi_callback_info info) {
  uv_loop_t loop, *thread, *made;
  loop.data = &loop;
  idles = 0;
  int failed = uv_loop_init(&loop);
  printf("init %s, data %d, alive %d\n", name_of(failed), loop.data == &loop, uv_loop_alive(&loop));
  napi_get_uv_event_loop(env, &thread);
  uv_async_init(thread, &outer, awake);
  outer.data = (void *)1;
  uv_async_send(&outer);
  uv_timer_t a;
  uv_idle_t idle;
  uv_timer_init(&loop, &a); uv_timer_init(&loop, &b); uv_timer_init(&loop, &c);
  a.data = (void *)20; b.data = (void *)10; c.data = 0;
  printf("loop of it %d\n", uv_handle_get_loop((uv_handle_t *)&a) == &loop);
  uv_timer_start(&a, ticked, 200, 0);
  uv_idle_init(&loop, &idle);
  uv_idle_start(&idle, idled);
  say("nowait", uv_run(&loop, UV_RUN_NOWAIT));
  say("default", uv_run(&loop, UV_RUN_DEFAULT));
  uv_timer_start(&a, stops, 1, 0); uv_timer_start(&b, ticked, 300, 0);
  say("stopped", uv_run(&loop, UV_RUN_DEFAULT));
  uv_unref((uv_handle_t *)&b);
  say("nothing to wait for", uv_run(&loop, UV_RUN_DEFAULT));
  // another thread wakes it
  uv_async_t async;
  uv_thread_t other;
  uv_async_init(&loop, &async, awake);
  async.data = (void *)2;
  uv_thread_create(&other, sends, &async);
  say("woken", uv_run(&loop, UV_RUN_DEFAULT));
  uv_thread_join(&other);
  int n = 0;
  printf("close %s\n", name_of(uv_loop_close(&loop)));
  uv_walk(&loop, counts, &n);
  say("handles", n);
  say("end", uv_run(&loop, UV_RUN_DEFAULT));
  printf("close %s\n", name_of(uv_loop_close(&loop)));
  made = uv_loop_new();
  say("new", made != NULL && uv_run(made, UV_RUN_DEFAULT) == 0);
  uv_loop_delete(made);
  return NULL;
}

// ---- processes

typedef struct { uv_process_t process; uv_timer_t timer; napi_env env; napi_ref done; } Child;
static void ended(uv_process_t *p, int64_t status, int signal) {
  printf("ended %lld %d, kill %s\n", (long long)status, signal, name_of(uv_process_kill(p, 0)));
  fflush(stdout);
  uv_close((uv_handle_t *)p, closed);
}
static int start(uv_loop_t *loop, uv_process_t *p, char **args, char **env, const char *folder, unsigned flags) {
  uv_stdio_container_t stdio[4];
  memset(stdio, 0, sizeof stdio);
  stdio[1].flags = UV_INHERIT_FD; stdio[1].data.fd = 1;
  stdio[2].flags = UV_INHERIT_FD; stdio[2].data.fd = 1;
  uv_process_options_t o;
  memset(&o, 0, sizeof o);
  o.file = args[0]; o.args = args; o.env = env; o.cwd = folder; o.exit_cb = ended; o.stdio = stdio; o.stdio_count = 3; o.flags = flags;
  return uv_spawn(loop, p, &o);
}
static void kills(uv_timer_t *t) { printf("kill %s\n", name_of(uv_process_kill(t->data, SIGKILL))); }

static napi_value processes(napi_env env, napi_callback_info info) {
  uv_loop_t loop;
  uv_process_t p;
  uv_loop_init(&loop);
  // (it waits, so that what it says comes after what is said here)
  char *hello[] = { "/bin/sh", "-c", "sleep 0.1; echo $WORD $0 $(pwd); cat; exit 3", "zero", NULL }, *with[] = { "WORD=hello", "PATH=/usr/bin:/bin", NULL };
  int failed = start(&loop, &p, hello, with, "/usr", 0);
  printf("spawn %s, pid %d\n", name_of(failed), uv_process_get_pid(&p) == p.pid && p.pid > 0);
  fflush(stdout);
  say("run", uv_run(&loop, UV_RUN_DEFAULT));
  char *none[] = { "/no/such/program", NULL };
  failed = start(&loop, &p, none, NULL, NULL, 0);
  printf("spawn %s, active %d\n", name_of(failed), uv_is_active((uv_handle_t *)&p));
  uv_close((uv_handle_t *)&p, closed);
  say("run", uv_run(&loop, UV_RUN_DEFAULT));
  // by the search path, which is that of the process
  char *sleeps[] = { "sleep", "60", NULL };
  uv_timer_t t;
  uv_timer_init(&loop, &t);
  t.data = &p;
  uv_timer_start(&t, kills, 5, 0);
  printf("spawn %s\n", name_of(start(&loop, &p, sleeps, NULL, NULL, UV_PROCESS_DETACHED)));
  say("run", uv_run(&loop, UV_RUN_DEFAULT));
  // (not where it kills: whether the child is gone in the same round is up to the kernel)
  uv_close((uv_handle_t *)&t, closed);
  say("run", uv_run(&loop, UV_RUN_DEFAULT));
  printf("close %s\n", name_of(uv_loop_close(&loop)));
  fflush(stdout);
  return NULL;
}
/** In the loop of the thread, which goes on for it. */
static napi_value later(napi_env env, napi_callback_info info) {
  static uv_process_t p;
  uv_loop_t *loop;
  napi_get_uv_event_loop(env, &loop);
  char *args[] = { "/bin/sh", "-c", "sleep 0.05; echo later; kill -9 $$", NULL };
  printf("spawn %s\n", name_of(start(loop, &p, args, NULL, NULL, 0)));
  fflush(stdout);
  return NULL;
}

NAPI_MODULE_INIT() {
  napi_value f;
  napi_create_function(env, "timers", NAPI_AUTO_LENGTH, timers, NULL, &f); napi_set_named_property(env, exports, "timers", f);
  napi_create_function(env, "processes", NAPI_AUTO_LENGTH, processes, NULL, &f); napi_set_named_property(env, exports, "processes", f);
  napi_create_function(env, "later", NAPI_AUTO_LENGTH, later, NULL, &f); napi_set_named_property(env, exports, "later", f);
  return exports;
}
