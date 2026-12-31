// steps COUNT OUT PROGRAM ARGUMENTS... : as sample.c, but from SIGUSR1 on it goes instruction by instruction and writes the place of each (8 bytes), without repeats
//
// OUT gets 128 words for each time: the place in the code, the system call or -1, and 126 words from the top of the stack. When there are COUNT of them, OUT.code gets the names
// that V8 gave its machine code, if it did (--perf-basic-prof), and OUT.maps what was where in memory; that one is written last. The program goes on until this one ends.
// For Linux on x86-64. A profiler that only looks at the program's own clock would not see the system calls, and one that runs inside of it changes what it looks at.
#define _GNU_SOURCE
#include <errno.h>
#include <signal.h>
#include <stddef.h>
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

/* The kernel's clock starts over when a tick falls into it, which it does each time when stepped: it runs to its return, where a breakpoint of the processor waits. */
static unsigned long long vdso, vdso_end;
static void find_vdso(pid_t p) {
  char l[512];
  snprintf(l, sizeof l, "/proc/%d/maps", p);
  FILE *f = fopen(l, "r");
  while (f && fgets(l, sizeof l, f)) if (strstr(l, "[vdso]")) sscanf(l, "%llx-%llx", &vdso, &vdso_end);
  if (f) fclose(f);
}
static int run_on(pid_t p) { /* from the middle of it: on for a moment, until it is elsewhere */
  int st;
  for (;;) {
    if (ptrace(PTRACE_CONT, p, 0, 0) != 0) return -1;
    usleep(20);
    if (ptrace(PTRACE_INTERRUPT, p, 0, 0) != 0 || waitpid(p, &st, 0) < 0 || !WIFSTOPPED(st)) return -1;
    unsigned long long at = ptrace(PTRACE_PEEKUSER, p, offsetof(struct user_regs_struct, rip), 0);
    if (at < vdso || at >= vdso_end) return 0;
  }
}
static int run_through(pid_t p) {
  int st;
  unsigned long long sp = ptrace(PTRACE_PEEKUSER, p, offsetof(struct user_regs_struct, rsp), 0), back = ptrace(PTRACE_PEEKDATA, p, sp, 0);
  if (ptrace(PTRACE_POKEUSER, p, offsetof(struct user, u_debugreg[0]), back) != 0 || ptrace(PTRACE_POKEUSER, p, offsetof(struct user, u_debugreg[7]), 1) != 0) return run_on(p);
  int sig = 0;
  for (;;) {
    if (ptrace(PTRACE_CONT, p, 0, sig) != 0 || waitpid(p, &st, 0) < 0 || !WIFSTOPPED(st)) return -1;
    if (WSTOPSIG(st) == SIGTRAP) break;
    sig = WSTOPSIG(st);
  }
  ptrace(PTRACE_POKEUSER, p, offsetof(struct user, u_debugreg[7]), 0);
  return 0;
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
  setvbuf(f, NULL, _IOFBF, 1 << 20);
  ptrace(PTRACE_INTERRUPT, p, 0, 0);
  waitpid(p, &st, 0);
  unsigned long long last = 0;
  find_vdso(p);
  { char n[4096]; snprintf(n, sizeof n, "%s.began", out); FILE *g = fopen(n, "w"); if (g) fclose(g); }
  int sig = 0;
  for (long i = 0; i < count; i++) {
    if (ptrace(PTRACE_SINGLESTEP, p, 0, sig) != 0 || waitpid(p, &st, 0) < 0 || !WIFSTOPPED(st)) { fprintf(stderr, "steps: the program ended after %ld\n", i); return 6; }
    sig = WSTOPSIG(st) == SIGTRAP ? 0 : WSTOPSIG(st);
    unsigned long long at = ptrace(PTRACE_PEEKUSER, p, offsetof(struct user_regs_struct, rip), 0);
    if (at >= vdso && at < vdso_end) {
      fwrite(&at, 8, 1, f);
      if ((i == 0 ? run_on(p) : run_through(p)) != 0) { fprintf(stderr, "steps: lost in the clock\n"); return 7; }
      at = ptrace(PTRACE_PEEKUSER, p, offsetof(struct user_regs_struct, rip), 0);
    }
    if (at != last) fwrite(&at, 8, 1, f);
    last = at;
  }
  ptrace(PTRACE_CONT, p, 0, 0);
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
