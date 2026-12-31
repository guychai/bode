// ages DIR < 8 bytes for each access (address, length from bit 52 on, bit 63 for a store), as a changed lackey writes them : how old the memory is that a warm server reads and writes, above all that of new objects
//
// (Each is followed by the place in the code.) DIR/pid names the server; when DIR/go exists the model begins, when DIR/count does the counting. Age is how many other lines of 64 bytes were touched since a line was touched last (LRU stack distance),
// among those that miss 32 KB. A new object is known by three stores side by side, of its empty list. (Measuring only.)
#define _GNU_SOURCE
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
typedef uint64_t u64;
enum { T = 1 << 24, H = 1 << 24, OBJ = 96 };
static u64 key[H]; static uint32_t last[H], who[T]; static int32_t tree[T + 1]; static uint32_t now = 1, live;
static uint32_t find(u64 line) { uint32_t i = (line * 0x9E3779B97F4A7C15ull) >> 40; while (key[i] && key[i] != line) i = (i + 1) & (H - 1); return i; }
static void add(uint32_t i, int d) { for (; i <= T; i += i & -i) tree[i] += d; }
static uint32_t upto(uint32_t i) { uint32_t s = 0; for (; i; i -= i & -i) s += tree[i]; return s; }
static void compact(void) { uint32_t n = 1; for (uint32_t t = 1; t < now; t++) if (who[t]) { uint32_t s = who[t]; who[t] = 0; who[n] = s; last[s - 1] = n++; } now = n; memset(tree, 0, sizeof tree); for (uint32_t i = 1; i <= T; i++) { if (i < now) tree[i]++; uint32_t p = i + (i & -i); if (p <= T) tree[p] += tree[i]; } }
static uint32_t age(u64 line) { // and touches it
  uint32_t s = find(line), a = 0xFFFFFFFF;
  if (key[s]) { a = live - upto(last[s]); add(last[s], -1); who[last[s]] = 0; } else { key[s] = line; live++; if (live > H / 2) { fprintf(stderr, "too many lines\n"); exit(1); } }
  if (now >= T - 1) { last[s] = 0; compact(); }
  last[s] = now; who[now] = s + 1; add(now++, 1); return a;
}
static u64 l1[64][8]; static int hit(u64 line) { u64 *s = l1[line & 63]; int i = 0; while (i < 7 && s[i] != line) i++; int h = s[i] == line; memmove(s + 1, s, i * 8); s[0] = line; return h; }
#define KINDS 40
static struct { u64 from, to; char name[60]; u64 n, m1, m8, w1, w8, fresh1, lists; uint32_t mod; } R[KINDS]; static int regions;
static void maps(const char *dir) {
  char n[200], l[600]; int pid = 0; snprintf(n, 200, "%s/pid", dir); FILE *f = fopen(n, "r"); if (f) { if (fscanf(f, "%d", &pid) != 1) pid = 0; fclose(f); }
  snprintf(n, 200, "/proc/%d/maps", pid); f = fopen(n, "r"); if (!f) { perror(n); return; }
  while (fgets(l, 600, f)) { u64 a, b; char what[300] = ""; if (sscanf(l, "%lx-%lx %*s %*s %*s %*s %299s", &a, &b, what) < 2 || b - a < 300000 || regions == KINDS - 1) continue; char *base = strrchr(what, '/'); R[regions].from = a; R[regions].to = b; snprintf(R[regions].name, 60, "%s %.1f MB", *what ? base ? base + 1 : what : "memory", (b - a) / 1048576.0); regions++; }
  fclose(f); snprintf(R[regions].name, 60, "elsewhere"); R[regions].to = ~0ull; regions++;
}
static long near[191]; static u64 since, own; // where the stores after it are, which tells where in an object its list is
static u64 low, high; static uint32_t mod, *missed; // the table of objects, and when each place in it missed
#define KEEP 2000000
static uint32_t *ages, *gaps; static u64 fresh, first; static u64 news, prev;
static int less(const void *a, const void *b) { uint32_t x = *(uint32_t *)a, y = *(uint32_t *)b; return x < y ? -1 : x > y; }
#define PLACES (1 << 20)
static struct { u64 ip, n, far, low, high; int r; } P[PLACES];
static void note(u64 ip, int r, uint32_t d, u64 a) { uint32_t i = ((ip * 64 + r) * 0x9E3779B97F4A7C15ull) >> 44; while (P[i].ip && (P[i].ip != ip || P[i].r != r)) i = (i + 1) & (PLACES - 1); if (!P[i].ip) { P[i].ip = ip; P[i].r = r; P[i].low = a; } P[i].n++; P[i].far += d >= 131072; if (a < P[i].low) P[i].low = a; if (a > P[i].high) P[i].high = a; }
static char buf[1 << 22] __attribute__((aligned(8)));
int main(int argc, char **argv) {
  char go[200], count[200]; snprintf(go, 200, "%s/go", argv[1]); snprintf(count, 200, "%s/count", argv[1]); (void)argc;
  ages = malloc(KEEP * 4); gaps = malloc(KEEP * 4); missed = calloc(1 << 22, 4); static uint32_t of[1 << 22]; // 4 M places
  int on = 0, counting = 0; long have = 0, got; u64 a1 = 0, a2 = 0, total = 0, blocks = 0; uint32_t clock = 1;
  while ((got = read(0, buf + have, sizeof buf - have)) > 0) {
    have += got; if (!on) { if (access(go, F_OK) == 0) { on = 1; maps(argv[1]); fprintf(stderr, "begins\n"); } }
    if (on && !counting && ++blocks % 64 == 0 && access(count, F_OK) == 0) { counting = 1; int t = 0; for (int i = 0; i < regions; i++) if (R[i].to - R[i].from >= 96 << 20 && R[i].lists > R[t].lists) t = i; low = R[t].from; high = R[t].to; mod = R[t].mod; for (int i = 0; i < regions; i++) R[i].n = R[i].m1 = R[i].m8 = R[i].w1 = R[i].w8 = R[i].fresh1 = 0; fresh = first = news = total = 0; fprintf(stderr, "counts\n"); }
    char *p = buf, *end = buf + have;
    for (; end - p >= 16; p += 16) {
      u64 x, ip; memcpy(&x, p, 8); memcpy(&ip, p + 8, 8); if (!on) continue; int w = x >> 63, size = x >> 52 & 2047; u64 a = x & ((1ull << 52) - 1); total++; clock++;
      if (w && size == 8 && a == a1 + 8 && a1 == a2 + 8) { // an empty list
        u64 at = a2; if (!counting) { for (int i = 0; i < regions; i++) if (at >= R[i].from && at < R[i].to) { R[i].lists++; R[i].mod = at % OBJ + 1; break; } }
        if (counting && at >= low && at < high && at % OBJ == mod - 1) { uint32_t place = (at - (mod - 1)) / OBJ & ((1 << 22) - 1); news++; since = clock; own = at; if (news < KEEP) { uint64_t d = at > prev ? at - prev : prev - at; gaps[news] = d > 0xFFFFFFF0 ? 0xFFFFFFF0 : d; } prev = at;
          if (missed[place] && clock - missed[place] < 4000) { first++; if (fresh < KEEP) ages[fresh++] = of[place]; for (int i = 0; i < regions; i++) if (at >= R[i].from && at < R[i].to) R[i].fresh1++; } missed[place] = 0; } }
      if (w && since && clock - since < 30 && a + 95 > own && a < own + 95) near[a + 95 - own]++;
      a2 = a1; a1 = w && size == 8 ? a : 0;
      u64 line = a >> 6; if (hit(line)) continue;
      uint32_t d = age(line); int i = 0; while (a < R[i].from || a >= R[i].to) i++;
      R[i].n++; if (counting && d >= 16384) note(ip, i, d, a); if (d >= 16384) { R[i].m1++; R[i].w1 += w; if (counting && a >= low + OBJ && a < high) { uint32_t place = (a - (mod - 1)) / OBJ & ((1 << 22) - 1); missed[place] = clock; of[place] = d; } } if (d >= 131072) { R[i].m8++; R[i].w8 += w; }
    }
    have = end - p; memmove(buf, p, have);
  }
  if (getenv("NEAR")) for (int i = 0; i < 191; i++) if (near[i] > (long)(news / 100)) printf("store at %d: %ld\n", i - 95, near[i]);
  double n = atof(getenv("REQUESTS") ? getenv("REQUESTS") : "1");
  printf("%.0f reads and writes a request; %.1f new objects, table of objects %lx to %lx (%.1f MB)\n%-34s %10s %10s %8s %10s %8s %10s\n", total / n, news / n, low, high, (high - low) / 1048576.0, "a request, beyond", "32 KB", "1 MB", "written", "8 MB", "written", "new objects");
  for (int i = 0; i < regions; i++) if (R[i].n / n >= 1) printf("%-34s %10.1f %10.1f %8.1f %10.1f %8.1f %10.1f\n", R[i].name, R[i].n / n, R[i].m1 / n, R[i].w1 / n, R[i].m8 / n, R[i].w8 / n, R[i].fresh1 / n);
  qsort(ages, fresh, 4, less); qsort(gaps + 1, news < KEEP ? news : KEEP - 1, 4, less); u64 g = news < KEEP ? news : KEEP - 1;
  if (fresh) { printf("new objects whose place was not in 1 MB: %.1f a request; age of these in MB of other lines:", first / n); for (int q = 10; q < 100; q += 20) printf(" %d%% %.1f", q, ages[fresh * q / 100] == 0xFFFFFFFF ? -1 : ages[fresh * q / 100] / 16384.0); printf("\n"); }
  if (g > 1) { printf("bytes from one new object to the next:"); for (int q = 10; q < 100; q += 20) printf(" %d%% %u", q, gaps[1 + g * q / 100]); printf("\n"); }
  if (getenv("PLACES")) { FILE *f = fopen(getenv("PLACES"), "w"); for (int i = 0; i < PLACES; i++) if (P[i].ip) { u64 ip = P[i].ip; int c = 0; while (ip < R[c].from || ip >= R[c].to) c++; fprintf(f, "%lx %s|%lx %s|%lx %.2f %.2f %lx %lx\n", ip, R[c].name, R[c].from, R[P[i].r].name, R[P[i].r].from, P[i].n / n, P[i].far / n, P[i].low, P[i].high); } fclose(f); }
  return 0;
}
