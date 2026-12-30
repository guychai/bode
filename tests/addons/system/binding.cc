// What libuv tells addons about the machine and the process, beside what node:os says; V8's clock and the spaces of its heap; and work whose name is no value but the address of a text, as napi-rs 1 has it.
#include <node_api.h>
#include <uv.h>
#include <v8.h>
#include <stdlib.h>
#include <string>
#include <string.h>

namespace v8::base { struct TimeTicks { int64_t us; static TimeTicks Now(); }; }

static napi_value text(napi_env env, const std::string &s) { napi_value r; napi_create_string_utf8(env, s.data(), s.size(), &r); return r; }
static std::string num(double n) { char b[64]; snprintf(b, sizeof b, "%.0f", n); return b; }

static napi_value look(napi_env env, napi_callback_info info) {
  std::string s; int n = 0, sum = 0;
  uv_cpu_info_t *cpus; s += "cpus " + num(uv_cpu_info(&cpus, &n)) + " " + num(n);
  for (int i = 0; i < n; i++) { if (i == 0) s += std::string(" ") + cpus[i].model + " " + num(cpus[i].speed > 0); sum += cpus[i].cpu_times.user > 0 && cpus[i].cpu_times.idle > 0; }
  s += " " + num(sum) + "\n"; uv_free_cpu_info(cpus, n);
  uv_interface_address_t *all; s += "interfaces " + num(uv_interface_addresses(&all, &n)) + "\n";
  for (int i = 0; i < n; i++) {
    char a[64], m[64], mac[32]; uv_ip_name((sockaddr *)&all[i].address, a, sizeof a); uv_ip_name((sockaddr *)&all[i].netmask, m, sizeof m);
    unsigned char *p = (unsigned char *)all[i].phys_addr; snprintf(mac, sizeof mac, "%02x:%02x:%02x:%02x:%02x:%02x", p[0], p[1], p[2], p[3], p[4], p[5]);
    s += std::string(all[i].name) + " " + a + " " + m + " " + mac + " " + num(all[i].is_internal) + "\n";
  }
  uv_free_interface_addresses(all, n);
  uv_passwd_t u; s += "user " + num(uv_os_get_passwd(&u)); s += std::string(" ") + u.username + " " + num(u.uid) + " " + num(u.gid) + " " + (u.shell ? u.shell : "none") + " " + u.homedir + "\n"; uv_os_free_passwd(&u);
  s += "root " + num(uv_os_get_passwd2(&u, 0)); s += std::string(" ") + u.username + "\n"; uv_os_free_passwd(&u);
  uv_group_t g; s += "group " + num(uv_os_get_group(&g, 0)); s += std::string(" ") + g.groupname + " " + num(g.gid) + " " + num(g.members[0] == NULL) + "\n"; uv_os_free_group(&g);
  s += "nobody " + num(uv_os_get_passwd2(&u, 987654)) + " " + num(uv_os_get_group(&g, 987654)) + "\n";
  uv_env_item_t *vars; s += "variables " + num(uv_os_environ(&vars, &n));
  for (int i = 0; i < n; i++) if (!strcmp(vars[i].name, "BODE_TEST")) s += std::string(" ") + vars[i].value; uv_os_free_environ(vars, n);
  uv_rusage_t r; memset(&r, 0, sizeof r); int c = uv_getrusage(&r); s += "\nusage " + num(c) + " " + num(r.ru_maxrss > 1000) + num(r.ru_utime.tv_sec * 1e6 + r.ru_utime.tv_usec > 0) + num(r.ru_minflt > 0) + "\n";
  uv_timespec64_t t; c = uv_clock_gettime(UV_CLOCK_MONOTONIC, &t); s += "clocks " + num(c); double now = uv_hrtime(); s += " " + num(now - (t.tv_sec * 1e9 + t.tv_nsec) < 1e9 && now >= t.tv_sec * 1e9 + t.tv_nsec);
  c = uv_clock_gettime(UV_CLOCK_REALTIME, &t); s += " " + num(c) + " " + num(t.tv_sec > 1700000000) + " " + num(uv_clock_gettime((uv_clock_id)7, &t)) + " " + num(uv_clock_gettime(UV_CLOCK_REALTIME, NULL));
  double ticks = v8::base::TimeTicks::Now().us; s += " " + num(ticks >= (double)(int64_t)(now / 1000) && ticks - now / 1000 < 1e6) + "\n";
  s += "kinds"; size_t argc = 4; napi_value a[4]; napi_get_cb_info(env, info, &argc, a, NULL, NULL);
  for (size_t i = 0; i < argc; i++) { int fd; napi_get_value_int32(env, a[i], &fd); s += " " + num(uv_guess_handle(fd)); }
  v8::Isolate *isolate = v8::Isolate::GetCurrent(); v8::HeapSpaceStatistics space; size_t used = 0; s += "\nspaces " + num(isolate->NumberOfHeapSpaces());
  for (size_t i = 0; i < isolate->NumberOfHeapSpaces(); i++) if (isolate->GetHeapSpaceStatistics(&space, i)) { s += std::string(" ") + space.space_name(); used += space.space_used_size(); }
  s += " " + num(used > 100000) + num(isolate->GetHeapSpaceStatistics(&space, 99));
  return text(env, s + "\nparallel " + num(uv_available_parallelism()));
}
// A thread that asks about the handle and counts a reference before it wakes the loop, as WebRTC does.
static uv_async_t bell; static uv_thread_t other; static napi_ref heard; static napi_env home; static std::string seen;
static void closed(uv_handle_t *h) {
  napi_handle_scope scope; napi_open_handle_scope(home, &scope); napi_value f, u, a; uint32_t n; napi_reference_unref(home, heard, &n); seen += " closed " + num(uv_is_closing(h) != 0) + " count " + num(n);
  napi_get_reference_value(home, heard, &f); napi_get_undefined(home, &u); a = text(home, seen); napi_call_function(home, u, f, 1, &a, NULL); napi_delete_reference(home, heard); napi_close_handle_scope(home, scope);
}
static void rang(uv_async_t *h) { uv_thread_join(&other); seen += " rang " + num(uv_is_closing((uv_handle_t *)h) != 0); uv_close((uv_handle_t *)h, closed); seen += " " + num(uv_is_closing((uv_handle_t *)h) != 0); }
static void asks(void *) {
  uv_handle_t *h = (uv_handle_t *)&bell; seen = "closing " + num(uv_is_closing(h) != 0) + " data " + num(uv_handle_get_data(h) == &seen) + " kind " + num(uv_handle_get_type(h)) + " loop " + num(uv_handle_get_loop(h) == bell.loop);
  uint32_t n; seen += " counts " + num(napi_reference_ref(home, heard, &n)) + num(napi_reference_ref(home, heard, NULL)) + num(napi_reference_unref(home, heard, NULL));
  if (!uv_is_closing(h)) uv_async_send(&bell);
}
static napi_value ring(napi_env env, napi_callback_info info) {
  size_t n = 1; napi_value f; napi_get_cb_info(env, info, &n, &f, NULL, NULL); napi_create_reference(env, f, 1, &heard); home = env;
  uv_loop_t *loop; napi_get_uv_event_loop(env, &loop); uv_async_init(loop, &bell, rang); uv_handle_set_data((uv_handle_t *)&bell, &seen); uv_thread_create(&other, asks, NULL); return NULL;
}
static void nothing(napi_env, void *) {}
static void done(napi_env env, napi_status, void *work) { napi_delete_async_work(env, *(napi_async_work *)work); free(work); }
static napi_value work(napi_env env, napi_callback_info) {
  alignas(8) static const char name[] = "napi_rs_async"; napi_value r; napi_async_work *w = (napi_async_work *)malloc(sizeof *w);
  napi_status s = napi_create_async_work(env, NULL, (napi_value)name, nothing, done, w, w); if (s == napi_ok) napi_queue_async_work(env, *w);
  napi_create_uint32(env, s, &r); return r;
}
NAPI_MODULE_INIT() {
  napi_property_descriptor p[] = { { "look", 0, look, 0, 0, 0, napi_default, 0 }, { "work", 0, work, 0, 0, 0, napi_default, 0 }, { "ring", 0, ring, 0, 0, 0, napi_default, 0 } };
  napi_define_properties(env, exports, 3, p); return exports;
}
