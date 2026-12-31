// LD_PRELOAD sampler: CLOCK_MONOTONIC timer, PC plus candidate return addresses. Raw output to $SAMP_OUT.<pid>
#define _GNU_SOURCE
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <stdint.h>
#include <string.h>
#include <time.h>
#include <ucontext.h>
#include <unistd.h>
#include <sys/syscall.h>
#include <sys/mman.h>
#include <fcntl.h>
#define N 60000
#define D 6
#define W 160
static uint64_t (*X)[W];
static uint64_t (*S)[D]; static volatile long n; static int on; static uint64_t lo, hi, slo, shi; static timer_t t;
static void h(int s, siginfo_t *i, void *u) {
  if (!on) return; if (n >= N) return;
  ucontext_t *c = u; uint64_t *r = S[n++]; r[0] = c->uc_mcontext.gregs[REG_RIP];
  uint64_t *sp = (uint64_t*)c->uc_mcontext.gregs[REG_RSP]; int k = 1; { uint64_t *x = X[n - 1]; for (int j = 0; j < W && (uint64_t)sp >= slo && (uint64_t)(sp + j) < shi; j++) x[j] = sp[j]; }
  for (int j = 0; j < 2000 && k < D && (uint64_t)(sp + j) < shi && (uint64_t)sp >= slo; j++) { uint64_t v = sp[j]; if (v >= lo && v < hi) { r[k++] = v; } }
}
static void toggle(int s) { on = !on; }
static void start(void) {
  FILE *f = fopen("/proc/self/maps", "r"); char l[512]; char exe[400]; ssize_t m = readlink("/proc/self/exe", exe, 399); if (m > 0) exe[m] = 0;
  while (fgets(l, 512, f)) { uint64_t a, b; char p[8]; sscanf(l, "%lx-%lx %7s", &a, &b, p); if (strstr(l, exe) && p[2] == 'x') { if (!lo) lo = a; hi = b; } if (strstr(l, "[stack]")) { slo = a - (512ull<<20); shi = b; } }
  fclose(f);
  X = mmap(0, sizeof(*X) * N, 3, MAP_PRIVATE | MAP_ANONYMOUS | MAP_NORESERVE, -1, 0);
  S = mmap(0, sizeof(*S) * N, 3, MAP_PRIVATE | MAP_ANONYMOUS | MAP_NORESERVE, -1, 0);
}
__attribute__((constructor)) static void init(void) {
  if (!getenv("SAMP_OUT")) return; start();
  struct sigaction a = {0}; a.sa_sigaction = h; a.sa_flags = SA_SIGINFO | SA_RESTART | SA_ONSTACK; sigaction((SIGRTMIN + 3), &a, 0);
  struct sigaction b = {0}; b.sa_handler = toggle; b.sa_flags = SA_RESTART; sigaction(SIGUSR2, &b, 0);
  on = !getenv("SAMP_WAIT");
  struct sigevent e = {0}; e.sigev_notify = SIGEV_THREAD_ID; e.sigev_signo = (SIGRTMIN + 3); e._sigev_un._tid = syscall(SYS_gettid);
  timer_create(CLOCK_MONOTONIC, &e, &t); int us = getenv("SAMP_US") ? atoi(getenv("SAMP_US")) : 200;
  struct itimerspec it = { { 0, us * 1000 }, { 0, us * 1000 } }; timer_settime(t, 0, &it, 0);
}
__attribute__((destructor)) static void fini(void) {
  if (!S) return; on = 0; signal((SIGRTMIN + 3), SIG_IGN); struct itimerspec z = {0}; timer_settime(t, 0, &z, 0);
  char p[512]; snprintf(p, 512, "%s.%d", getenv("SAMP_OUT"), getpid()); FILE *o = fopen(p, "w");
  FILE *f = fopen("/proc/self/maps", "r"); char l[512]; while (fgets(l, 512, f)) fprintf(o, "M %s", l); fclose(f);
  for (long i = 0; i < n; i++) { fprintf(o, "S"); for (int k = 0; k < D && S[i][k]; k++) fprintf(o, " %lx", S[i][k]); if (getenv("SAMP_STACK")) { fprintf(o, " |"); for (int k = 0; k < W; k++) fprintf(o, " %lx", X[i][k]); } fprintf(o, "\n"); }
  fclose(o);
}
