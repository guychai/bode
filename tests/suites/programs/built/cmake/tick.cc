// An object of C++, a worker with progress, and a function that a thread of its own calls.
#include <napi.h>
#include <thread>
#include <chrono>
class Counter : public Napi::ObjectWrap<Counter> {
 public:
  static Napi::Function Make(Napi::Env env) { return DefineClass(env, "Counter", {InstanceMethod("add", &Counter::Add), InstanceAccessor("n", &Counter::Get, nullptr), StaticValue("kind", Napi::String::New(env, "counter"))}); }
  explicit Counter(const Napi::CallbackInfo& i) : Napi::ObjectWrap<Counter>(i) { if (i.Length() && !i[0].IsNumber()) throw Napi::TypeError::New(i.Env(), "a number, please"); n = i.Length() ? i[0].As<Napi::Number>().Int32Value() : 0; }
 private:
  Napi::Value Add(const Napi::CallbackInfo& i) { n += i[0].ToNumber().Int32Value(); return i.This(); }
  Napi::Value Get(const Napi::CallbackInfo& i) { return Napi::Number::New(i.Env(), n); }
  int n;
};
class Work : public Napi::AsyncProgressWorker<int> {
 public:
  Work(Napi::Function done, Napi::Function step, bool bad) : AsyncProgressWorker(done), step(Napi::Persistent(step)), bad(bad) {}
  void Execute(const ExecutionProgress& p) override { for (int i = 1; i <= 3; i++) { p.Send(&i, 1); std::this_thread::sleep_for(std::chrono::milliseconds(20)); } if (bad) SetError("bad work"); }
  void OnProgress(const int* d, size_t) override { step.Call({Napi::Number::New(Env(), *d)}); }
 private:
  Napi::FunctionReference step; bool bad;
};
Napi::Value Start(const Napi::CallbackInfo& i) { (new Work(i[0].As<Napi::Function>(), i[1].As<Napi::Function>(), i[2].ToBoolean()))->Queue(); return i.Env().Undefined(); }
Napi::Value Ticks(const Napi::CallbackInfo& i) {
  auto f = Napi::ThreadSafeFunction::New(i.Env(), i[0].As<Napi::Function>(), "ticks", 2, 1);
  int n = i[1].ToNumber();
  std::thread([f, n]() mutable { for (int k = 0; k < n; k++) f.BlockingCall(new int(k), [](Napi::Env env, Napi::Function g, int* v) { g.Call({Napi::Number::New(env, *v)}); delete v; }); f.Release(); }).detach();
  return i.Env().Undefined();
}
Napi::Object Init(Napi::Env env, Napi::Object e) { e["Counter"] = Counter::Make(env); e["start"] = Napi::Function::New(env, Start, "start"); e["ticks"] = Napi::Function::New(env, Ticks); env.AddCleanupHook([] { puts("cleaned up"); fflush(stdout); }); return e; }
NODE_API_MODULE(tick, Init)
