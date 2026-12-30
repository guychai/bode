// Files and names of hosts through libuv: at once, also on a thread of the pool and with no loop, as rocksdb-native does; and with callbacks.
#include <node_api.h>
#include <uv.h>
#include <fcntl.h>
#include <netdb.h>
#include <stdlib.h>
#include <string>
#include <string.h>

struct Text { std::string s; Text &operator<<(const std::string &t) { s += t; return *this; } }; // (`<<` goes from left to right, `+` need not)
static std::string num(long long n) { return " " + std::to_string(n); }
static napi_env home; static napi_ref heard;
static void tell(const Text &t) {
  const std::string &s = t.s; napi_handle_scope scope; napi_open_handle_scope(home, &scope); napi_value f, u, a; napi_get_reference_value(home, heard, &f); napi_get_undefined(home, &u);
  napi_create_string_utf8(home, s.data(), s.size(), &a); napi_call_function(home, u, f, 1, &a, NULL); napi_close_handle_scope(home, scope);
}
static uv_loop_t *loop; static std::string dir; static Text seen;

static void all(uv_loop_t *l, Text &s, std::string name) {
  uv_fs_t r; std::string d = dir + "/" + name, f = d + "/file";
  s << "mkdir" << num(uv_fs_mkdir(l, &r, d.c_str(), 0750, NULL)); uv_fs_req_cleanup(&r); s << num(uv_fs_mkdir(l, &r, d.c_str(), 0750, NULL)) << num(r.result); uv_fs_req_cleanup(&r);
  s << " open" << num(uv_fs_open(l, &r, f.c_str(), O_RDONLY, 0, NULL)) << num(r.fs_type) << num(r.path == f.c_str()); uv_fs_req_cleanup(&r); s << num(r.path == NULL);
  int fd = uv_fs_open(l, &r, f.c_str(), O_RDWR | O_CREAT | O_EXCL, 0640, NULL); s << num(fd > 2) << num(r.result == fd) << num(fcntl(fd, F_GETFD)); uv_fs_req_cleanup(&r);
  char a[] = "one ", b[] = "two ", c[] = "three"; uv_buf_t w[] = { uv_buf_init(a, 4), uv_buf_init(b, 0), uv_buf_init(b, 4), uv_buf_init(c, 5) };
  s << "\nwrite" << num(uv_fs_write(l, &r, fd, w, 4, -1, NULL)) << num(r.bufs == NULL); uv_fs_req_cleanup(&r); s << num(uv_fs_write(l, &r, fd, w, 1, 20, NULL)) << num(uv_fs_write(l, &r, fd, w, 0, 0, NULL)) << num(uv_fs_write(l, &r, 9999, w, 2, 0, NULL)) << num(uv_fs_write(l, &r, 9999, w + 1, 1, 0, NULL));
  char x[8], y[64]; memset(x, 0, 8); memset(y, 0, 64); uv_buf_t t[] = { uv_buf_init(x, 6), uv_buf_init(y, 60) };
  s << " read" << num(uv_fs_read(l, &r, fd, t, 2, 2, NULL)) << " " << x << "|" << y << "|" << (y + 14) << num(uv_fs_read(l, &r, fd, t, 1, -1, NULL)) << num(uv_fs_read(l, &r, fd, t, 1, 500, NULL)) << num(uv_fs_read(l, &r, fd, NULL, 1, 0, NULL)) << num(uv_fs_read(l, NULL, fd, t, 1, 0, NULL));
  s << " close" << num(uv_fs_close(l, &r, fd, NULL)) << num(uv_fs_close(l, &r, fd, NULL)); uv_fs_req_cleanup(&r); uv_fs_req_cleanup(NULL);
  std::string many(5000, 'm'); uv_buf_t *lots = new uv_buf_t[2500]; for (int i = 0; i < 2500; i++) lots[i] = uv_buf_init(&many[2 * i], 2);
  fd = uv_fs_open(l, &r, f.c_str(), O_RDWR | O_APPEND, 0, NULL); s << " lots" << num(uv_fs_write(l, &r, fd, lots, 2500, -1, NULL)) << num(uv_fs_read(l, &r, fd, lots, 2500, 0, NULL)); uv_fs_close(l, &r, fd, NULL); delete[] lots;
  s << " unlink" << num(uv_fs_unlink(l, &r, f.c_str(), NULL)) << num(uv_fs_unlink(l, &r, f.c_str(), NULL)) << num(uv_fs_unlink(l, &r, d.c_str(), NULL)) << "\n"; uv_fs_req_cleanup(&r);
}

// one after the other with callbacks; paths and lists of buffers are gone before the work begins
static uv_fs_t req; static int fd; static char room[16];
static void gone(uv_fs_t *r) { seen << " unlinked" << num(r->result); uv_fs_req_cleanup(r); tell(seen); }
static void closed(uv_fs_t *r) { seen << " closed" << num(r->result); uv_fs_req_cleanup(r); std::string p = dir + "/later"; uv_fs_unlink(loop, r, p.c_str(), gone); p.assign(p.size(), 'x'); }
static void has(uv_fs_t *r) { seen << " read" << num(r->result) << " " << room; uv_fs_req_cleanup(r); uv_fs_close(loop, r, fd, closed); }
static void wrote(uv_fs_t *r) { seen << " wrote" << num(r->result); uv_fs_req_cleanup(r); uv_buf_t *b = new uv_buf_t[5]; for (int i = 0; i < 5; i++) b[i] = uv_buf_init(room + i, 1); uv_fs_read(loop, r, fd, b, 5, 1, has); memset(b, 0, 5 * sizeof *b); delete[] b; }
static void opened(uv_fs_t *r) { seen << "opened" << num(r->result > 2) << num(r->data == &seen) << num(!strcmp(r->path, (dir + "/later").c_str())); fd = r->result; uv_fs_req_cleanup(r); static char t[] = "abcdefgh"; uv_buf_t b = uv_buf_init(t, 8); uv_fs_write(loop, r, fd, &b, 1, 0, wrote); b.base = NULL; }

static std::string names(struct addrinfo *a) { Text s; for (; a; a = a->ai_next) { char t[64]; uv_ip_name(a->ai_addr, t, sizeof t); s << " " << t << num(ntohs(((sockaddr_in *)a->ai_addr)->sin_port)) << num(a->ai_socktype) << num(a->ai_family); } return s.s; }
static void found(uv_getaddrinfo_t *r, int status, struct addrinfo *a) { tell(Text() << "found" << num(status) << num(a == r->addrinfo) << num(r->data == &seen) << names(a)); uv_freeaddrinfo(a); delete r; }
static void look(const char *host, const char *service, struct addrinfo *hints) {
  uv_getaddrinfo_t *r = new uv_getaddrinfo_t; int c = uv_getaddrinfo(loop, r, NULL, host, service, hints); Text s; s << "at once" << num(c) << names(c ? NULL : r->addrinfo); if (!c) uv_freeaddrinfo(r->addrinfo); tell(s);
  r->data = &seen; c = uv_getaddrinfo(loop, r, found, host, service, hints); if (c) { tell(Text() << "later" << num(c)); delete r; }
}

static uv_work_t job; static Text worked;
static void work(uv_work_t *) { all(NULL, worked, "pool"); uv_getaddrinfo_t r; worked << "name" << num(uv_getaddrinfo(NULL, &r, NULL, "127.0.0.1", "80", NULL)); uv_freeaddrinfo(r.addrinfo); }
static void after(uv_work_t *, int) { tell(worked); }

static napi_value run(napi_env env, napi_callback_info info) {
  size_t n = 2; napi_value a[2]; napi_get_cb_info(env, info, &n, a, NULL, NULL); char b[512]; napi_get_value_string_utf8(env, a[0], b, sizeof b, &n); dir = b;
  home = env; napi_create_reference(env, a[1], 1, &heard); napi_get_uv_event_loop(env, &loop);
  Text s; all(loop, s, "here"); tell(s);
  uv_queue_work(loop, &job, work, after);
  std::string p = dir + "/later"; req.data = &seen; s = Text(); s << "queued" << num(uv_fs_open(loop, &req, p.c_str(), O_RDWR | O_CREAT, 0600, opened)); p.assign(p.size(), 'x'); tell(s);
  struct addrinfo h; memset(&h, 0, sizeof h); h.ai_family = AF_INET; h.ai_socktype = SOCK_STREAM; look("localhost", "443", &h); h.ai_flags = AI_NUMERICHOST; look("localhost", NULL, &h); h.ai_family = AF_INET6; look("::1", "7", &h); h.ai_socktype = 77; look("::1", "7", &h);
  look(NULL, NULL, NULL); tell(Text() << "none" << num(uv_getaddrinfo(NULL, new uv_getaddrinfo_t, found, "::1", NULL, NULL)) << num(uv_get_osfhandle(7)) << num(uv_open_osfhandle((uv_os_fd_t)8)));
  return NULL;
}
NAPI_MODULE_INIT() { napi_value f; napi_create_function(env, "run", 3, run, NULL, &f); napi_set_named_property(env, exports, "run", f); return exports; }
