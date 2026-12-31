// The same with V8's classes, node.h and libuv: each call makes something of a kind and drops it.
#include <node.h>
#include <node_buffer.h>
#include <node_object_wrap.h>
#include <v8-profiler.h>
#include <uv.h>
#include <atomic>
#include <cstdio>
#include <cstdlib>
#include <cstring>

using namespace v8;
using Info = const FunctionCallbackInfo<Value> &;
#define KIND(name) static void name(Info args)
#define ISOLATE Isolate *isolate = args.GetIsolate(); Local<Context> context = isolate->GetCurrentContext(); (void)context
static std::atomic<long> made{0}, gone{0};
struct Thing { Global<Object> object; char bytes[64]; Thing() { made++; } ~Thing() { gone++; } };
static Local<String> text(Isolate *isolate, const char *s) { return String::NewFromUtf8(isolate, s).ToLocalChecked(); }

KIND(global) { ISOLATE; Global<Object> g(isolate, Object::New(isolate)); Global<Object> moved = g.Pass(); moved.Reset(); }
KIND(persistent) { ISOLATE; Persistent<Object> p(isolate, Object::New(isolate)); p.Reset(isolate, Object::New(isolate)); p.Reset(); }
KIND(weak) {
  ISOLATE; auto *t = new Thing; t->object.Reset(isolate, Object::New(isolate));
  t->object.SetWeak(t, [](const WeakCallbackInfo<Thing> &info) { info.GetParameter()->object.Reset(); info.SetSecondPassCallback([](const WeakCallbackInfo<Thing> &info) { delete info.GetParameter(); }); }, WeakCallbackType::kParameter);
}
KIND(weakWithoutCall) { ISOLATE; auto *t = new Thing; t->object.Reset(isolate, Object::New(isolate)); t->object.SetWeak(); t->object.Reset(); delete t; }
struct Wrapped : node::ObjectWrap { Wrapped() { made++; } ~Wrapped() { gone++; } void to(Local<Object> o) { Wrap(o); Ref(); Unref(); } };
static Global<Function> &maker = *new Global<Function>();
KIND(objectWrap) {
  ISOLATE;
  if (maker.IsEmpty()) { Local<FunctionTemplate> t = FunctionTemplate::New(isolate); t->InstanceTemplate()->SetInternalFieldCount(1); maker.Reset(isolate, t->GetFunction(context).ToLocalChecked()); }
  (new Wrapped)->to(maker.Get(isolate)->NewInstance(context).ToLocalChecked());
}
static void nothing(Info) {}
KIND(functions) { ISOLATE; Local<Function> f = Function::New(context, nothing, Object::New(isolate)).ToLocalChecked(); f->SetName(text(isolate, "f")); f->Call(context, f, 0, nullptr).ToLocalChecked(); }
KIND(templates) {
  ISOLATE; Local<FunctionTemplate> t = FunctionTemplate::New(isolate, nothing, External::New(isolate, &made));
  t->SetClassName(text(isolate, "C")); t->InstanceTemplate()->SetInternalFieldCount(2);
  t->PrototypeTemplate()->Set(isolate, "a", FunctionTemplate::New(isolate, nothing, Local<Value>(), Signature::New(isolate, t)));
  t->InstanceTemplate()->SetNativeDataProperty(text(isolate, "b"), [](Local<Name>, const PropertyCallbackInfo<Value> &) {});
  Local<FunctionTemplate> below = FunctionTemplate::New(isolate); below->Inherit(t);
  below->GetFunction(context).ToLocalChecked()->NewInstance(context).ToLocalChecked();
}
KIND(objectTemplates) {
  ISOLATE; Local<ObjectTemplate> t = ObjectTemplate::New(isolate); t->SetInternalFieldCount(1);
  t->SetHandler(NamedPropertyHandlerConfiguration([](Local<Name>, const PropertyCallbackInfo<Value> &) { return Intercepted::kNo; }));
  Local<Object> o = t->NewInstance(context).ToLocalChecked(); o->SetAlignedPointerInInternalField(0, &made, kEmbedderDataTypeTagDefault); o->Get(context, text(isolate, "x")).ToLocalChecked();
}
KIND(contexts) {
  ISOLATE; Local<Context> c = Context::New(isolate); Context::Scope scope(c);
  Local<Script> s = Script::Compile(c, text(isolate, "globalThis.a = [1, 2]; function f() { return a; } f().length")).ToLocalChecked();
  if (s->Run(c).ToLocalChecked().As<Number>()->Value() != 2) abort();
}
KIND(scripts) {
  ISOLATE; static int n; char s[80]; snprintf(s, sizeof s, "(function f%d(a) { return a + %d; })(1)", n, n); n = (n + 1) % 200; // (V8 keeps those that it has seen for a while)
  ScriptOrigin origin(text(isolate, "leaks.js")); ScriptCompiler::Source source(text(isolate, s), origin);
  Local<UnboundScript> u = ScriptCompiler::CompileUnboundScript(isolate, &source).ToLocalChecked(); u->BindToCurrentContext()->Run(context).ToLocalChecked();
}
KIND(externals) { ISOLATE; External::New(isolate, &made); }
KIND(externalBuffers) { ISOLATE; node::Buffer::New(isolate, static_cast<char *>(malloc(200)), 200, [](char *data, void *) { free(data); gone++; }, nullptr).ToLocalChecked(); made++; }
KIND(buffers) { ISOLATE; char *data = static_cast<char *>(malloc(200)); memset(data, 1, 200); node::Buffer::New(isolate, data, 200).ToLocalChecked(); node::Buffer::Copy(isolate, "abc", 3).ToLocalChecked(); node::Buffer::New(isolate, 500).ToLocalChecked(); }
KIND(backingStores) {
  ISOLATE; auto own = ArrayBuffer::NewBackingStore(isolate, 400); Local<ArrayBuffer> a = ArrayBuffer::New(isolate, std::move(own)); std::shared_ptr<BackingStore> held = a->GetBackingStore();
  made++; ArrayBuffer::New(isolate, ArrayBuffer::NewBackingStore(malloc(100), 100, [](void *data, size_t, void *) { free(data); gone++; }, nullptr));
}
struct Resource : String::ExternalOneByteStringResource { char bytes[100]; Resource() { memset(bytes, 'x', 100); made++; } ~Resource() override { gone++; } const char *data() const override { return bytes; } size_t length() const override { return 100; } };
KIND(externalTexts) { ISOLATE; String::NewExternalOneByte(isolate, new Resource).ToLocalChecked(); }
KIND(texts) { ISOLATE; static int n; char s[80]; snprintf(s, sizeof s, "a text that was not there before %d", n++); String::Utf8Value v(isolate, String::Concat(isolate, text(isolate, s), text(isolate, " more"))); String::Value w(isolate, text(isolate, s)); if (v.length() < 5 || w.length() < 5) abort(); }
KIND(names) { ISOLATE; Local<Object> o = Object::New(isolate); o->SetPrivate(context, Private::New(isolate, text(isolate, "p")), o).Check(); o->Set(context, Symbol::New(isolate, text(isolate, "s")), o).Check(); o->SetPrivate(context, Private::ForApi(isolate, text(isolate, "leaks")), o).Check(); }
KIND(scopes) {
  ISOLATE;
  for (int i = 0; i < 10; i++) { HandleScope scope(isolate); for (int j = 0; j < 100; j++) Number::New(isolate, j + 0.5); [&] { EscapableHandleScope inner(isolate); return inner.Escape(Object::New(isolate)); }(); SealHandleScope seal(isolate); }
}
KIND(manyHandles) { ISOLATE; for (int i = 0; i < 5000; i++) Number::New(isolate, i + 0.5); }
KIND(caught) { ISOLATE; TryCatch c(isolate); isolate->ThrowException(Exception::TypeError(text(isolate, "an error"))); if (!c.HasCaught()) abort(); c.StackTrace(context).IsEmpty(); c.Message()->Get(); }
KIND(promises) { ISOLATE; Local<Promise::Resolver> r = Promise::Resolver::New(context).ToLocalChecked(); r->GetPromise()->Then(context, Function::New(context, nothing).ToLocalChecked()).ToLocalChecked(); r->Resolve(context, Object::New(isolate)).Check(); }
KIND(collections) { ISOLATE; Local<Map> m = Map::New(isolate); Local<Set> s = Set::New(isolate); for (int i = 0; i < 20; i++) { m->Set(context, Number::New(isolate, i), s).ToLocalChecked(); s->Add(context, Number::New(isolate, i)).ToLocalChecked(); } m->AsArray(); }
KIND(json) { ISOLATE; JSON::Stringify(context, JSON::Parse(context, text(isolate, "{\"a\":[1,2,{\"b\":\"c\"}]}")).ToLocalChecked()).ToLocalChecked(); }
KIND(asyncResources) { ISOLATE; node::AsyncResource r(isolate, Object::New(isolate), "leaks"); r.MakeCallback(args[0].As<Function>(), 0, nullptr).ToLocalChecked(); }
KIND(callbackScopes) { ISOLATE; Local<Object> o = Object::New(isolate); node::async_context c = node::EmitAsyncInit(isolate, o, "leaks"); { node::CallbackScope scope(isolate, o, c); } node::EmitAsyncDestroy(isolate, c); }
KIND(hooks) { ISOLATE; auto *t = new Thing; auto f = [](void *) {}; node::AddEnvironmentCleanupHook(isolate, f, t); node::RemoveEnvironmentCleanupHook(isolate, f, t); delete t; auto h = node::AddEnvironmentCleanupHook(isolate, [](void *, void (*done)(void *), void *data) { done(data); }, nullptr); node::RemoveEnvironmentCleanupHook(std::move(h)); }

/** The function to call at the end of something in the loop. */
struct Later { Isolate *isolate; Global<Function> f; Later(Info args) : isolate(args.GetIsolate()), f(isolate, args[0].As<Function>()) { made++; }
  void end() { { HandleScope scope(isolate); Local<Context> c = isolate->GetCurrentContext(); node::MakeCallback(isolate, c->Global(), f.Get(isolate), 0, nullptr, { 0, 0 }).ToLocalChecked(); } gone++; delete this; } };
static uv_loop_t *loop(Info args) { return node::GetCurrentEventLoop(args.GetIsolate()); }
KIND(works) { auto *w = new uv_work_t; w->data = new Later(args); uv_queue_work(loop(args), w, [](uv_work_t *) {}, [](uv_work_t *w, int) { static_cast<Later *>(w->data)->end(); delete w; }); }
KIND(timers) { auto *t = new uv_timer_t; uv_timer_init(loop(args), t); t->data = new Later(args); uv_timer_start(t, [](uv_timer_t *t) { uv_close(reinterpret_cast<uv_handle_t *>(t), [](uv_handle_t *h) { static_cast<Later *>(h->data)->end(); delete reinterpret_cast<uv_timer_t *>(h); }); }, 0, 0); }
KIND(asyncs) { auto *a = new uv_async_t; a->data = new Later(args); uv_async_init(loop(args), a, [](uv_async_t *a) { uv_close(reinterpret_cast<uv_handle_t *>(a), [](uv_handle_t *h) { static_cast<Later *>(h->data)->end(); delete reinterpret_cast<uv_async_t *>(h); }); }); uv_async_send(a); }
KIND(idles) {
  auto close = [](uv_handle_t *h) { if (h->data != nullptr) static_cast<Later *>(h->data)->end(); free(h); };
  auto *i = static_cast<uv_idle_t *>(malloc(sizeof(uv_idle_t))); auto *p = static_cast<uv_prepare_t *>(malloc(sizeof(uv_prepare_t))); auto *c = static_cast<uv_check_t *>(malloc(sizeof(uv_check_t)));
  uv_idle_init(loop(args), i); uv_prepare_init(loop(args), p); uv_check_init(loop(args), c); i->data = p->data = nullptr; c->data = new Later(args);
  uv_idle_start(i, [](uv_idle_t *) {}); uv_prepare_start(p, [](uv_prepare_t *) {}); uv_check_start(c, [](uv_check_t *) {});
  uv_close(reinterpret_cast<uv_handle_t *>(i), close); uv_close(reinterpret_cast<uv_handle_t *>(p), close); uv_close(reinterpret_cast<uv_handle_t *>(c), close);
}
KIND(loops) { uv_loop_t l; if (uv_loop_init(&l) != 0) abort(); uv_timer_t t; uv_timer_init(&l, &t); uv_timer_start(&t, [](uv_timer_t *t) { uv_close(reinterpret_cast<uv_handle_t *>(t), nullptr); }, 0, 0); uv_run(&l, UV_RUN_DEFAULT); if (uv_loop_close(&l) != 0) abort(); }
KIND(cpuProfiles) { ISOLATE; CpuProfiler *p = CpuProfiler::New(isolate); p->StartProfiling(text(isolate, "leaks"), true); CpuProfile *r = p->StopProfiling(text(isolate, "leaks")); if (r == nullptr) abort(); r->GetTopDownRoot()->GetFunctionName(); r->Delete(); p->Dispose(); }
KIND(heapProfiles) {
  ISOLATE; HeapProfiler *p = isolate->GetHeapProfiler(); p->StartSamplingHeapProfiler(128, 16); args[0].As<Function>()->Call(context, Undefined(isolate), 0, nullptr).ToLocalChecked();
  AllocationProfile *r = p->GetAllocationProfile(); if (r == nullptr || r->GetRootNode() == nullptr) abort(); delete r; p->StopSamplingHeapProfiler();
}
KIND(count) { ISOLATE; Local<Value> pair[] = { Number::New(isolate, static_cast<double>(made.load())), Number::New(isolate, static_cast<double>(gone.load())) }; args.GetReturnValue().Set(Array::New(isolate, pair, 2)); }

NODE_MODULE_INIT() {
#define SET(f) NODE_SET_METHOD(exports, #f, f)
  SET(global); SET(persistent); SET(weak); SET(weakWithoutCall); SET(objectWrap); SET(functions); SET(templates); SET(objectTemplates); SET(contexts); SET(scripts); SET(externals); SET(externalBuffers); SET(buffers);
  SET(backingStores); SET(externalTexts); SET(texts); SET(names); SET(scopes); SET(manyHandles); SET(caught); SET(promises); SET(collections); SET(json); SET(asyncResources); SET(callbackScopes); SET(hooks); SET(works); SET(timers);
  SET(asyncs); SET(idles); SET(loops); SET(cpuProfiles); SET(heapProfiles); SET(count);
}
