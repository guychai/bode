// What node:ffi calls in several threads at once: functions that call back.
#include <stdint.h>
#include <stdlib.h>
#include <unistd.h>

/** Calls f(0), f(1), … and gives the sum of what comes back. */
int64_t each(int32_t (*f)(int32_t), int32_t n, int32_t pause) {
  int64_t sum = 0;
  for (int32_t i = 0; i < n; i++) { sum += f(i); if (pause) usleep(pause); }
  return sum;
}
double mix(double a, int32_t b, float c, int64_t d, double (*f)(double, int32_t)) { return f(a * c, b) + (double)d; }
int32_t inner(int32_t (*f)(int32_t), int32_t (*g)(int32_t), int32_t n) { return n == 0 ? 0 : f(g(n)) + inner(f, g, n - 1); }
