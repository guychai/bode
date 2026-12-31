// sample COUNT OUT BIN ARGS... : runs the program; from its SIGUSR2 on (told by the file /tmp/go) it stops the main thread every ~0.5 ms; writes pc, orig_rax and 126 words of the stack for each
#define _GNU_SOURCE
#include <stdio.h>
#include <stdlib.h>
#include <signal.h>
#include <string.h>
#include <errno.h>
#include <sys/ptrace.h>
#include <sys/uio.h>
#include <sys/user.h>
#include <sys/wait.h>
#include <unistd.h>
int main(int c, char **v) {
  long n = atol(v[1]); int st; pid_t p = fork();
  if (!p) { execv(v[3], v + 3); _exit(127); }
  while (access("/tmp/go", F_OK)) { usleep(20000); if (waitpid(p, &st, WNOHANG) == p) { fprintf(stderr, "ended %x\n", st); return 3; } }
  if (ptrace(PTRACE_SEIZE, p, 0, 0)) { perror("seize"); return 4; }
  FILE *f = fopen(v[2], "wb"), *m; setvbuf(f, 0, _IOFBF, 1 << 20); unsigned long w[128];
  for (long i = 0; i < n; i++) {
    usleep(300 + rand() % 400);
    if (ptrace(PTRACE_INTERRUPT, p, 0, 0)) { perror("interrupt"); break; }
    if (waitpid(p, &st, 0) < 0 || !WIFSTOPPED(st)) { fprintf(stderr, "sample: ended after %ld with %x\n", i, st); break; }
    int s = WSTOPSIG(st); struct user_regs_struct r; ptrace(PTRACE_GETREGS, p, 0, &r);
    memset(w, 0, sizeof w); w[0] = r.rip; w[1] = r.orig_rax; struct iovec l = {w + 2, 126 * 8}, q = {(void *)r.rsp, 126 * 8}; process_vm_readv(p, &l, 1, &q, 1, 0); fwrite(w, 8, 128, f);
    ptrace(PTRACE_CONT, p, 0, st >> 16 ? 0 : s);
  }
  fclose(f); char a[99], b[4096], o[4096];
  snprintf(a, 99, "/proc/%d/maps", p); snprintf(o, 4096, "%s.maps", v[2]); if ((m = fopen(a, "r"))) { f = fopen(o, "w"); while (fgets(b, 4096, m)) fputs(b, f); fclose(f); }
  snprintf(a, 99, "/tmp/perf-%d.map", p); snprintf(o, 4096, "%s.map", v[2]); if ((m = fopen(a, "r"))) { f = fopen(o, "w"); size_t k; while ((k = fread(b, 1, 4096, m)) > 0) fwrite(b, 1, k, f); fclose(f); }
  snprintf(a, 99, "/proc/%d/stat", p); snprintf(o, 4096, "%s.stat", v[2]); if ((m = fopen(a, "r"))) { f = fopen(o, "w"); while (fgets(b, 4096, m)) fputs(b, f); fclose(f); }
  kill(p, SIGKILL); return 0;
}
