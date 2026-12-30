// Datagram sockets of libuv: sending at once and later, receiving in memory that the addon gives, connections, options, groups, and the end with some still waiting.
#include <node_api.h>
#include <uv.h>
#include <stdlib.h>
#include <string>
#include <string.h>

struct Text { std::string s; Text &operator<<(const std::string &t) { s += t; return *this; } }; // (`<<` goes from left to right, `+` need not)
static std::string num(long long n) { return " " + std::to_string(n); }
static napi_env home; static napi_ref heard; static uv_loop_t *loop;
static void tell(const Text &t) {
  const std::string &s = t.s; napi_handle_scope scope; napi_open_handle_scope(home, &scope); napi_value f, u, a; napi_get_reference_value(home, heard, &f); napi_get_undefined(home, &u);
  napi_create_string_utf8(home, s.data(), s.size(), &a); napi_call_function(home, u, f, 1, &a, NULL); napi_close_handle_scope(home, scope);
}
static struct sockaddr_storage at(const char *ip, int port) { struct sockaddr_storage a; memset(&a, 0, sizeof a); if (uv_ip4_addr(ip, port, (sockaddr_in *)&a)) uv_ip6_addr(ip, port, (sockaddr_in6 *)&a); return a; }
#define SA(a) ((struct sockaddr *)&(a))

static uv_udp_t in, out, six, spare; static int port, calls, stage; static char here[65536]; static char big[60000];
static void nothing(uv_handle_t *h) { delete (uv_udp_t *)h; }
static void closed(uv_handle_t *h) { tell(Text() << "closed" << num(h == (uv_handle_t *)&in) << num(uv_is_closing(h) != 0)); }
static void attempt() {
  struct sockaddr_storage to = at("127.0.0.1", port); uv_buf_t t = uv_buf_init(big, 60000);
  tell(Text() << "apart" << num(uv_udp_connect(&out, NULL)) << num(uv_udp_try_send(&out, &t, 0, SA(to))) << num(uv_udp_try_send(&out, &t, 1, NULL)) << num(uv_udp_try_send(&out, &t, 1, SA(to))));
}
static void sent(uv_udp_send_t *r, int status) { tell(Text() << "sent" << num((long)r->data) << num(status) << num(r->handle == &out) << num(uv_udp_get_send_queue_count(&out))); long id = (long)r->data; delete r; if (id == 4) attempt(); }
static int send(const char *text, long id, const struct sockaddr *to) {
  uv_udp_send_t *r = new uv_udp_send_t; r->data = (void *)id; uv_buf_t b[] = { uv_buf_init((char *)text, strlen(text)), uv_buf_init((char *)"!", 1) };
  int c = uv_udp_send(r, &out, b, 2, to, sent); if (c) delete r; return c;
}
static void give(uv_handle_t *h, size_t wanted, uv_buf_t *b) { calls++; *b = uv_buf_init(here, stage == 1 ? 4 : stage == 2 ? 0 : sizeof here); if (calls == 1) tell(Text() << "wanted" << num(wanted) << num(h == (uv_handle_t *)&in)); }
static void waiting(uv_udp_send_t *r, int status) { static int n, cancelled; n++; if (status == UV_ECANCELED) cancelled++; else if (status) tell(Text() << "odd" << num(status)); if (r->data) tell(Text() << "waiting" << num(n) << num(cancelled > 0) << num(uv_udp_get_send_queue_size(r->handle))); delete r; }
static void flood() {
  // more than the buffer holds; the socket is closed with some of them unsent. Nobody reads the other end, a socket that is full takes it all the same
  uv_udp_t *u = new uv_udp_t; uv_udp_init(loop, u); struct sockaddr_storage to = at("127.0.0.1", port); int small = 4608, ok = 0;
  uv_udp_bind(u, SA(to = at("127.0.0.1", 0)), 0); uv_send_buffer_size((uv_handle_t *)u, &small); to = at("127.0.0.1", port);
  for (int i = 0; i < 40; i++) { uv_udp_send_t *r = new uv_udp_send_t; r->data = (void *)(long)(i == 39); uv_buf_t b = uv_buf_init(big, 1000); ok += uv_udp_send(r, u, &b, 1, SA(to), waiting) == 0; }
  tell(Text() << "flood" << num(ok) << num(uv_udp_get_send_queue_count(u)) << num(uv_udp_get_send_queue_size(u))); uv_close((uv_handle_t *)u, nothing);
}
static void got(uv_udp_t *h, ssize_t n, const uv_buf_t *b, const struct sockaddr *from, unsigned flags) {
  if (n == 0 && from == NULL) return;
  char ip[64] = "none"; if (from) uv_ip_name(from, ip, sizeof ip);
  if (n < 0) { tell(Text() << "got" << num(n) << num(from == NULL)); }
  else { Text s; s << "got" << num(n) << " " << std::string(b->base, n < 20 ? n : 20) << " " << ip << num(flags) << num(b->base == here); tell(s); }
  stage++;
  struct sockaddr_storage to = at("127.0.0.1", port);
  if (stage == 1) send("cut off", 2, SA(to));
  else if (stage == 2) send("no room", 3, SA(to));
  else if (stage == 3) { tell(Text() << "stop" << num(uv_udp_recv_stop(h)) << num(uv_is_active((uv_handle_t *)h)) << num(h->recv_cb == NULL)); tell(Text() << "again" << num(uv_udp_recv_start(h, give, got)) << num(uv_udp_recv_start(h, give, got))); }
  else if (stage == 4) {
    tell(Text() << "connect" << num(uv_udp_connect(&out, NULL)) << num(uv_udp_connect(&out, SA(to))) << num(uv_udp_connect(&out, SA(to))) << num(send("no", 9, SA(to))) << num(send("connected", 4, NULL)));
    struct sockaddr_storage p; int l = sizeof p; tell(Text() << "peer" << num(uv_udp_getpeername(&out, SA(p), &l)) << num(l) << num(ntohs(((sockaddr_in *)&p)->sin_port) == port));
  } else if (stage == 6) {
    uv_udp_recv_stop(h); flood();
    uv_close((uv_handle_t *)&in, closed); uv_close((uv_handle_t *)&out, closed); uv_close((uv_handle_t *)&six, NULL); uv_close((uv_handle_t *)&spare, NULL); tell(Text() << "closing" << num(uv_udp_getsockname(&in, NULL, NULL)));
  }
}
static napi_value run(napi_env env, napi_callback_info info) {
  size_t n = 1; napi_value a[1]; napi_get_cb_info(env, info, &n, a, NULL, NULL); home = env; napi_create_reference(env, a[0], 1, &heard); napi_get_uv_event_loop(env, &loop); memset(big, 'b', sizeof big);
  struct sockaddr_storage any = at("127.0.0.1", 0), name; int l = sizeof name, fd = -7;
  Text s; s << "init" << num(uv_udp_init(loop, &in)) << num(uv_udp_init(loop, &out)) << num(uv_udp_init_ex(loop, &six, AF_INET6)) << num(uv_udp_init(loop, &spare)) << num(uv_udp_init_ex(loop, &spare, 77)) << num(uv_udp_init_ex(loop, &spare, 4096)) << num(in.type) << num(uv_udp_using_recvmmsg(&in));
  s << num(uv_fileno((uv_handle_t *)&in, &fd)) << num(fd) << num(uv_udp_getsockname(&in, SA(name), &l)) << num(uv_udp_set_ttl(&in, 9)) << num(uv_is_active((uv_handle_t *)&in));
  tell(s); s = Text(); s << "bind" << num(uv_udp_bind(&in, SA(any), UV_UDP_IPV6ONLY)) << num(uv_udp_bind(&in, SA(any), 2)) << num(uv_udp_bind(&in, SA(any), UV_UDP_REUSEADDR)) << num(uv_udp_bind(&in, SA(any), 0));
  s << num(uv_udp_getsockname(&in, SA(name), &l)) << num(l); port = ntohs(((sockaddr_in *)&name)->sin_port); s << num(port > 0) << num(uv_fileno((uv_handle_t *)&in, &fd)) << num(fd > 2) << num(uv_udp_getpeername(&in, SA(name), &l));
  any.ss_family = 99; s << num(uv_udp_bind(&spare, SA(any), 0)); any = at("127.0.0.1", port); s << num(uv_udp_bind(&spare, SA(any), 0));
  tell(s); s = Text(); s << "options" << num(uv_udp_set_ttl(&in, 0)) << num(uv_udp_set_ttl(&in, 256)) << num(uv_udp_set_ttl(&in, 64)) << num(uv_udp_set_broadcast(&in, 1)) << num(uv_udp_set_multicast_ttl(&in, 300)) << num(uv_udp_set_multicast_ttl(&in, 3)) << num(uv_udp_set_multicast_loop(&in, 1));
  s << num(uv_udp_set_multicast_interface(&in, "127.0.0.1")) << num(uv_udp_set_multicast_interface(&in, "what")) << num(uv_udp_set_multicast_interface(&in, NULL)) << num(uv_udp_set_ttl(&six, 5));
  int v = 0; s << " size" << num(uv_recv_buffer_size((uv_handle_t *)&in, &v)) << num(v > 1000); v = 5000; s << num(uv_send_buffer_size((uv_handle_t *)&in, &v)); v = 0; s << num(uv_send_buffer_size((uv_handle_t *)&in, &v)) << num(v) << num(uv_send_buffer_size(NULL, &v));
  uv_timer_t *t = new uv_timer_t; uv_timer_init(loop, t); s << num(uv_send_buffer_size((uv_handle_t *)t, &v)) << num(uv_fileno((uv_handle_t *)t, &fd)); uv_close((uv_handle_t *)t, NULL);
  tell(s); s = Text(); s << "groups" << num(uv_udp_set_membership(&in, "239.1.2.3", "127.0.0.1", UV_JOIN_GROUP)) << num(uv_udp_set_membership(&in, "239.1.2.3", "127.0.0.1", UV_JOIN_GROUP)) << num(uv_udp_set_membership(&in, "239.1.2.3", "127.0.0.1", UV_LEAVE_GROUP)) << num(uv_udp_set_membership(&in, "239.1.2.3", "127.0.0.1", UV_LEAVE_GROUP));
  s << num(uv_udp_set_membership(&in, "nobody", NULL, UV_JOIN_GROUP)) << num(uv_udp_set_membership(&in, "239.1.2.3", "::1", UV_JOIN_GROUP)) << num(uv_udp_set_membership(&in, "239.1.2.3", "127.0.0.1", (uv_membership)5)) << num(uv_udp_set_membership(&in, "127.0.0.1", "127.0.0.1", UV_JOIN_GROUP));
  s << num(uv_udp_set_source_membership(&in, "232.1.2.3", "127.0.0.1", "127.0.0.9", UV_JOIN_GROUP)) << num(uv_udp_set_source_membership(&in, "232.1.2.3", "127.0.0.1", "127.0.0.9", UV_LEAVE_GROUP)) << num(uv_udp_set_source_membership(&in, "232.1.2.3", "127.0.0.1", "127.0.0.9", UV_LEAVE_GROUP));
  tell(s); s = Text(); s << "start" << num(uv_udp_recv_start(&in, NULL, got)) << num(uv_udp_recv_start(&in, give, got)) << num(uv_udp_recv_start(&in, give, got)) << num(uv_is_active((uv_handle_t *)&in)) << num(in.recv_cb == got) << num(uv_udp_recv_stop(&spare));
  struct sockaddr_storage to = at("127.0.0.1", port); s << " send" << num(send("no", 9, NULL)) << num(send("hello", 1, SA(to))) << num(uv_udp_get_send_queue_count(&out)) << num(uv_udp_get_send_queue_size(&out)) << num(out.send_queue_size) << num(uv_is_active((uv_handle_t *)&out));
  tell(s); return NULL;
}
NAPI_MODULE_INIT() { napi_value f; napi_create_function(env, "run", 3, run, NULL, &f); napi_set_named_property(env, exports, "run", f); return exports; }
