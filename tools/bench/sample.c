// sample COUNT OUT PROGRAM ARGUMENTS... : runs a program and, from its own SIGUSR1 on, stops the main thread about every half millisecond to look where it is.
//
// OUT gets 128 words for each time: the place in the code, the system call or -1, and 126 words from the top of the stack. When there are COUNT of them, OUT.code gets the names
// that V8 gave its machine code, if it did (--perf-basic-prof), and OUT.maps what was where in memory; that one is written last. The program goes on until this one ends.
// For Linux on x86-64. A profiler that only looks at the program's own clock would not see the system calls, and one that runs inside of it changes what it looks at.
#define _GNU_SOURCE
#include <errno.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/prctl.h>
#include <sys/ptrace.h>
#include <sys/uio.h>
#include <sys/user.h>
#include <sys/wait.h>
#include <unistd.h>

enum { WORDS = 128, STACK = WORDS - 2 };
static volatile sig_atomic_t begun;
static void begin(int s) { (void)s; begun = 1; }

static void copy(const char *from, const char *out, const char *end) {
  char name[4096], part[4096];
  snprintf(name, sizeof name, "%s.%s", out, end);
  FILE *a = fopen(from, "r"), *b = a ? fopen(name, "w") : NULL;
  if (!b) return;
  for (size_t n; (n = fread(part, 1, sizeof part, a)) > 0;) fwrite(part, 1, n, b);
  fclose(a);
  fclose(b);
}

int main(int argc, char **argv) {
  if (argc < 4) { fprintf(stderr, "sample COUNT OUT PROGRAM ARGUMENTS...\n"); return 2; }
  long count = atol(argv[1]);
  const char *out = argv[2];
  signal(SIGUSR1, begin);
  pid_t p = fork();
  if (p == 0) { prctl(PR_SET_PDEATHSIG, SIGKILL); execv(argv[3], argv + 3); perror(argv[3]); _exit(127); }
  int st;
  while (!begun) { usleep(10000); if (waitpid(p, &st, WNOHANG) == p) { fprintf(stderr, "sample: the program ended early\n"); return 3; } }
  if (ptrace(PTRACE_SEIZE, p, 0, 0) != 0) { perror("sample: ptrace"); return 4; }
  FILE *f = fopen(out, "wb");
  if (!f) { perror(out); return 5; }
  for (long i = 0; i < count; i++) {
    // (not at even distances, which could go along with the work)
    usleep(300 + rand() % 400);
    if (ptrace(PTRACE_INTERRUPT, p, 0, 0) != 0 || waitpid(p, &st, 0) < 0 || !WIFSTOPPED(st)) { fprintf(stderr, "sample: the program ended after %ld\n", i); return 6; }
    struct user_regs_struct r;
    unsigned long long w[WORDS] = {0};
    ptrace(PTRACE_GETREGS, p, 0, &r);
    w[0] = r.rip;
    w[1] = r.orig_rax;
    struct iovec to = {w + 2, STACK * 8}, from = {(void *)r.rsp, STACK * 8};
    process_vm_readv(p, &to, 1, &from, 1, 0);
    fwrite(w, 8, WORDS, f);
    // a signal that came in the meantime is handed on
    ptrace(PTRACE_CONT, p, 0, st >> 16 ? 0 : WSTOPSIG(st));
  }
  fclose(f);
  ptrace(PTRACE_INTERRUPT, p, 0, 0);
  waitpid(p, &st, 0);
  ptrace(PTRACE_DETACH, p, 0, 0);
  char name[64];
  snprintf(name, sizeof name, "/tmp/perf-%d.map", p);
  copy(name, out, "code");
  unlink(name);
  snprintf(name, sizeof name, "/proc/%d/maps", p);
  copy(name, out, "maps");
  waitpid(p, &st, 0);
  return 0;
}
