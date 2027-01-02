// collapse: every 2 s, merges the memory of processes with LARGE=table or LARGE=all in their environment into pages of 2 MB (process_madvise, MADV_COLLAPSE). Trial.
#define _GNU_SOURCE
#include <ctype.h>
#include <dirent.h>
#include <errno.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/syscall.h>
#include <sys/uio.h>
#include <unistd.h>
static int which(const char *pid) {
  char p[64], b[65536]; snprintf(p, 64, "/proc/%s/environ", pid); FILE *f = fopen(p, "r"); if (!f) return 0;
  size_t n = fread(b, 1, sizeof b - 1, f); fclose(f); b[n] = 0; int r = 0;
  for (char *s = b; s < b + n; s += strlen(s) + 1) { if (!strcmp(s, "LARGE=table")) r = 1; if (!strcmp(s, "LARGE=all")) r = 2; } return r;
}
int main(void) {
  for (;;) {
    DIR *d = opendir("/proc"); struct dirent *e;
    while ((e = readdir(d))) {
      if (!isdigit(e->d_name[0])) continue; int w = which(e->d_name); if (!w) continue;
      char p[64], l[512], x[64]; snprintf(p, 64, "/proc/%s/exe", e->d_name); ssize_t k = readlink(p, l, 500); if (k < 0) continue; l[k] = 0; if (!strstr(l, "bode")) continue;
      int fd = syscall(SYS_pidfd_open, atoi(e->d_name), 0); snprintf(p, 64, "/proc/%s/smaps", e->d_name); FILE *f = fopen(p, "r"); if (!f || fd < 0) continue;
      unsigned long a = 0, b = 0, t, u, rss = 0, big = 0, done = 0, sumr = 0, sumh = 0; char rights[8] = "", name[300] = "";
      struct { unsigned long a, b; } list[4096]; int m = 0;
      while (fgets(l, sizeof l, f)) {
        if (sscanf(l, "%lx-%lx %7s %*s %*s %*s %299s", &t, &u, rights, name) >= 3) { a = t; b = u; if (!strchr(l, '[') && !strchr(l, '/')) name[0] = 0; rss = 0; continue; }
        if (sscanf(l, "Rss: %lu", &rss) == 1) continue;
        if (sscanf(l, "AnonHugePages: %lu", &big) == 1) { int anon = name[0] == 0 || !strcmp(name, "[heap]");
          if (anon && rights[1] == 'w' && rights[3] == 'p' && rss >= 512 && (w == 2 || b - a >= 64ul << 20)) { sumr += rss; sumh += big; if (m < 4096) { list[m].a = (a + 0x1FFFFF) & ~0x1FFFFFul; list[m].b = b & ~0x1FFFFFul; m++; } } }
      }
      fclose(f);
      for (int i = 0; i < m; i++) for (unsigned long q = list[i].a; q < list[i].b; q += 2ul << 20) { struct iovec v = {(void *)q, 2ul << 20}; if (syscall(SYS_process_madvise, fd, &v, 1, 25, 0) > 0) done++; }
      fprintf(stderr, "collapse %s w%d: before %lu KB, %lu of them large; %lu pages are large now\n", e->d_name, w, sumr, sumh, done); close(fd);
    }
    closedir(d); sleep(2);
  }
}
