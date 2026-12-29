// An addon for several engines in one process. It counts what it makes and what is freed, in static memory, and notes what comes
// on a thread or for an environment that it was not made in.
#define _GNU_SOURCE
#define NAPI_VERSION 10
#include <node_api.h>
#include <pthread.h>
#include <stdatomic.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

#define KINDS 9
enum { INSTANCE, WRAP, REFERENCE_FINALIZER, WORK, FUNCTION, HOOK, ASYNC_HOOK, BUFFER, THREAD };
static const char *names[KINDS] = { "instances", "wraps", "finalizers", "works", "functions", "hooks", "asyncHooks", "buffers", "threads" };
static atomic_long made[KINDS], gone[KINDS], wrong, late;

typedef struct Instance { napi_env env; pthread_t thread; long magic, count, number; napi_ref kept[64]; int used; int ended; } Instance;
typedef struct Thing { Instance *of; napi_env env; pthread_t thread; int kind; long magic; } Thing;
#define MAGIC 0x5ca1ab1e

static Instance *instance(napi_env env) {
  void *data = NULL;
  napi_get_instance_data(env, &data);
  Instance *i = data;
  if (i == NULL || i->magic != MAGIC || i->env != env || !pthread_equal(i->thread, pthread_self())) { atomic_fetch_add(&wrong, 1); return NULL; }
  return i;
}
static Thing *thing(napi_env env, int kind) {
  Thing *t = malloc(sizeof *t);
  *t = (Thing){ instance(env), env, pthread_self(), kind, MAGIC };
  atomic_fetch_add(&made[kind], 1);
  return t;
}
static void over(Thing *t, napi_env env) {
  if (t->magic != MAGIC || !pthread_equal(t->thread, pthread_self()) || (env != NULL && env != t->env) || t->of->magic != MAGIC) atomic_fetch_add(&wrong, 1);
  t->magic = 0;
  atomic_fetch_add(&gone[t->kind], 1);
  free(t);
}
static void finalize(napi_env env, void *data, void *hint) { over(data, env); }
static void instance_gone(napi_env env, void *data, void *hint) {
  Instance *i = data;
  if (i->magic != MAGIC || !pthread_equal(i->thread, pthread_self())) atomic_fetch_add(&wrong, 1);
  i->magic = 0;
  atomic_fetch_add(&gone[INSTANCE], 1);
  free(i);
}

/** A function that was not carried out, as the thread is being stopped: its finalizer will not run. */
static void failed(napi_status s, Thing *t) { if (s != napi_ok) { if (s != napi_pending_exception && s != napi_cannot_run_js) atomic_fetch_add(&wrong, 1); over(t, NULL); } }

#define ARGS(n) size_t argc = n; napi_value argv[n], self; napi_get_cb_info(env, info, &argc, argv, &self, NULL); Instance *in = instance(env); (void)in
static napi_value number(napi_env env, double n) { napi_value v = NULL; napi_create_double(env, n, &v); return v; }
static int int_of(napi_env env, napi_value v) { int32_t n = 0; napi_get_value_int32(env, v, &n); return n; }

/** How many calls this environment has had, and its number. */
static napi_value count(napi_env env, napi_callback_info info) { ARGS(1); return number(env, (double)++in->count); }
static napi_value wrap(napi_env env, napi_callback_info info) { ARGS(1); Thing *t = thing(env, WRAP); failed(napi_wrap(env, argv[0], t, finalize, NULL, NULL), t); return argv[0]; }
/** Whether the object was wrapped by this environment. */
static napi_value unwrap(napi_env env, napi_callback_info info) { ARGS(1); void *t = NULL; napi_unwrap(env, argv[0], &t); return number(env, t != NULL && ((Thing *)t)->env == env && ((Thing *)t)->magic == MAGIC); }
static napi_value finalizer(napi_env env, napi_callback_info info) { ARGS(1); Thing *t = thing(env, REFERENCE_FINALIZER); failed(napi_add_finalizer(env, argv[0], t, finalize, NULL, NULL), t); return argv[0]; }
static napi_value keep(napi_env env, napi_callback_info info) { ARGS(1); int n = in->used++ % 64; if (in->kept[n]) napi_delete_reference(env, in->kept[n]); napi_create_reference(env, argv[0], 1, &in->kept[n]); return number(env, n); }
static napi_value kept(napi_env env, napi_callback_info info) { ARGS(1); napi_value v = NULL; napi_get_reference_value(env, in->kept[int_of(env, argv[0])], &v); return v; }
/** Many handles at once: each must still be what it was. */
static napi_value handles(napi_env env, napi_callback_info info) {
  ARGS(2);
  int n = int_of(env, argv[0]), first = int_of(env, argv[1]);
  napi_value *all = malloc(n * sizeof *all);
  for (int i = 0; i < n; i++) all[i] = number(env, first + i);
  double sum = 0;
  for (int i = 0; i < n; i++) { double d = -1; napi_get_value_double(env, all[i], &d); if (d != first + i) atomic_fetch_add(&wrong, 1); sum += d; }
  free(all);
  return number(env, sum);
}

static void free_bytes(napi_env env, void *data, void *hint) { memset(data, 0xdd, 64); free(data); over(hint, env); }
static napi_value buffer(napi_env env, napi_callback_info info) {
  ARGS(1);
  unsigned char *bytes = malloc(4096);
  memset(bytes, int_of(env, argv[0]), 4096);
  napi_value v = NULL;
  Thing *t = thing(env, BUFFER);
  failed(napi_create_external_arraybuffer(env, bytes, 4096, free_bytes, t, &v), t);
  return v;
}

typedef struct Work { Thing *t; napi_async_work work; napi_ref done; int ms, result; struct Held *held; } Work;
static void work_runs(napi_env env, void *data) { Work *w = data; usleep(w->ms * 1000); w->result = w->ms * 2; }
static void work_done(napi_env env, napi_status status, void *data) {
  Work *w = data;
  instance(env);
  napi_value fn = NULL, global, arg = number(env, w->result);
  if (napi_get_reference_value(env, w->done, &fn) == napi_ok && fn != NULL) { napi_get_global(env, &global); napi_call_function(env, global, fn, 1, &arg, NULL); }
  napi_delete_reference(env, w->done);
  if (napi_delete_async_work(env, w->work) != napi_ok) atomic_fetch_add(&wrong, 1);
  over(w->t, env);
  free(w);
}
static void work_cancelled(napi_env env, napi_status status, void *data) {
  Work *w = data;
  instance(env);
  if (status != (w->result == -1 ? napi_cancelled : napi_ok) || napi_delete_async_work(env, w->work) != napi_ok) atomic_fetch_add(&wrong, 1);
  over(w->t, env);
  free(w);
}
static napi_value work(napi_env env, napi_callback_info info) {
  ARGS(2);
  Work *w = calloc(1, sizeof *w);
  w->t = thing(env, WORK);
  w->ms = int_of(env, argv[0]);
  napi_create_reference(env, argv[1], 1, &w->done);
  napi_value name;
  napi_create_string_utf8(env, "engines", NAPI_AUTO_LENGTH, &name);
  napi_create_async_work(env, NULL, name, work_runs, work_done, w, &w->work);
  napi_queue_async_work(env, w->work);
  return NULL;
}

/** A work that ends only once `cancels` has gone through all of them, however slow the machine is: so each thread of the pool has one at most. */
typedef struct Held { atomic_int open, uses; } Held;
static void held_runs(napi_env env, void *data) {
  Held *h = ((Work *)data)->held;
  while (!atomic_load(&h->open)) usleep(200);
  if (atomic_fetch_sub(&h->uses, 1) == 1) free(h);
  work_runs(env, data);
}
/** Queues so many works and takes back what no thread has begun with: gives how many. */
static napi_value cancels(napi_env env, napi_callback_info info) {
  ARGS(1);
  int n = int_of(env, argv[0]), back = 0;
  Work **all = malloc(n * sizeof *all);
  Held *h = calloc(1, sizeof *h);
  atomic_store(&h->uses, n + 1);
  for (int i = 0; i < n; i++) {
    Work *w = all[i] = calloc(1, sizeof *w);
    w->t = thing(env, WORK);
    w->ms = 1;
    w->held = h;
    napi_value name;
    napi_create_string_utf8(env, "engines", NAPI_AUTO_LENGTH, &name);
    napi_create_async_work(env, NULL, name, held_runs, work_cancelled, w, &w->work);
    napi_queue_async_work(env, w->work);
  }
  for (int i = n - 1; i >= 0; i--) if (napi_cancel_async_work(env, all[i]->work) == napi_ok) { all[i]->result = -1; back++; }
  atomic_store(&h->open, 1);
  if (atomic_fetch_sub(&h->uses, back + 1) == back + 1) free(h);
  free(all);
  return number(env, back);
}

// Threads that call a function until they are told to stop, or `calls` times
typedef struct Caller { napi_threadsafe_function f; int calls, blocking; } Caller;
static void *caller(void *data) {
  Caller *c = data;
  int closing = 0;
  for (int i = 0; c->calls == 0 || i < c->calls; i++) {
    napi_status s = napi_call_threadsafe_function(c->f, malloc(16), c->blocking ? napi_tsfn_blocking : napi_tsfn_nonblocking);
    if (s == napi_closing) { closing = 1; break; } // (its count went with that)
    if (s == napi_queue_full) { usleep(100); i--; continue; }
    if (s != napi_ok) atomic_fetch_add(&wrong, 1);
    if (c->calls == 0) usleep(50);
  }
  if (!closing) napi_release_threadsafe_function(c->f, napi_tsfn_release);
  free(c);
  atomic_fetch_add(&gone[THREAD], 1);
  return NULL;
}
static void called(napi_env env, napi_value fn, void *context, void *data) {
  free(data); // (what is left in the queue at the end comes without an environment; malloc() is told of the bytes all the same)
  if (env == NULL) return;
  Thing *t = context;
  if (t->magic != MAGIC || t->env != env || !pthread_equal(t->thread, pthread_self())) atomic_fetch_add(&wrong, 1);
  napi_value global, arg = number(env, 1);
  napi_get_global(env, &global);
  napi_call_function(env, global, fn, 1, &arg, NULL);
}
static void function_gone(napi_env env, void *data, void *context) { over(context, env); }
/** (function, threads, calls of each or 0, whether the first of them waits for room). There is room for all if the calls end, and only one waits: Node
 * may forget the others. */
static napi_value calls(napi_env env, napi_callback_info info) {
  ARGS(4);
  napi_value name;
  napi_create_string_utf8(env, "engines", NAPI_AUTO_LENGTH, &name);
  int threads = int_of(env, argv[1]);
  napi_threadsafe_function f;
  Thing *t = thing(env, FUNCTION);
  if (napi_create_threadsafe_function(env, argv[0], NULL, name, int_of(env, argv[2]) == 0 ? 8 : 0, threads, NULL, function_gone, t, called, &f) != napi_ok) { atomic_fetch_add(&wrong, 1); return NULL; }
  for (int i = 0; i < threads; i++) {
    Caller *c = malloc(sizeof *c);
    *c = (Caller){ f, int_of(env, argv[2]), i == 0 && int_of(env, argv[3]) };
    atomic_fetch_add(&made[THREAD], 1);
    pthread_t id;
    pthread_create(&id, NULL, caller, c);
    pthread_detach(id);
  }
  return NULL;
}

static void hook_runs(void *data) { over(data, NULL); }
typedef struct AsyncHook { Thing *t; napi_async_cleanup_hook_handle handle; pthread_t id; } AsyncHook;
static void async_hook_runs(napi_async_cleanup_hook_handle handle, void *data) {
  AsyncHook *h = data;
  usleep(500);
  over(h->t, NULL);
  if (napi_remove_async_cleanup_hook(handle) != napi_ok) atomic_fetch_add(&wrong, 1);
  free(h);
}
static napi_value hooks(napi_env env, napi_callback_info info) {
  ARGS(1);
  napi_add_env_cleanup_hook(env, hook_runs, thing(env, HOOK));
  AsyncHook *h = calloc(1, sizeof *h);
  h->t = thing(env, ASYNC_HOOK);
  napi_add_async_cleanup_hook(env, async_hook_runs, h, &h->handle);
  return NULL;
}

/** Calls the function again and again for so many ms, or until it fails: a worker may be stopped in the middle. */
static napi_value busy(napi_env env, napi_callback_info info) {
  ARGS(2);
  napi_value global, result;
  napi_get_global(env, &global);
  for (int i = 0; i < int_of(env, argv[1]) * 10; i++) {
    napi_handle_scope scope;
    napi_open_handle_scope(env, &scope);
    napi_status s = napi_call_function(env, global, argv[0], 0, NULL, &result);
    napi_close_handle_scope(env, scope);
    if (s != napi_ok) { atomic_fetch_add(&late, 1); break; }
    usleep(100);
  }
  instance(env);
  return NULL;
}
static napi_value state(napi_env env, napi_callback_info info) {
  ARGS(1);
  napi_value o;
  napi_create_object(env, &o);
  for (int i = 0; i < KINDS; i++) {
    napi_value pair;
    napi_create_array(env, &pair);
    napi_set_element(env, pair, 0, number(env, (double)atomic_load(&made[i])));
    napi_set_element(env, pair, 1, number(env, (double)atomic_load(&gone[i])));
    napi_set_named_property(env, o, names[i], pair);
  }
  napi_set_named_property(env, o, "wrong", number(env, (double)atomic_load(&wrong)));
  return o;
}

NAPI_MODULE_INIT() {
  Instance *in = calloc(1, sizeof *in);
  in->env = env; in->thread = pthread_self(); in->magic = MAGIC;
  in->number = atomic_fetch_add(&made[INSTANCE], 1);
  napi_set_instance_data(env, in, instance_gone, NULL);
  static const struct { const char *name; napi_callback f; } all[] = { { "count", count }, { "wrap", wrap }, { "unwrap", unwrap }, { "finalizer", finalizer }, { "keep", keep }, { "kept", kept },
    { "handles", handles }, { "buffer", buffer }, { "work", work }, { "cancels", cancels }, { "calls", calls }, { "hooks", hooks }, { "busy", busy }, { "state", state } };
  for (size_t i = 0; i < sizeof all / sizeof *all; i++) {
    napi_value fn;
    napi_create_function(env, all[i].name, NAPI_AUTO_LENGTH, all[i].f, NULL, &fn);
    napi_set_named_property(env, exports, all[i].name, fn);
  }
  return exports;
}
