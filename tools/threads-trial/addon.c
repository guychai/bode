#include <stddef.h>
typedef void *E, *V, *I; int napi_get_cb_info(E,I,size_t*,V*,V*,void**); int napi_call_function(E,V,V,size_t,const V*,V*); int napi_get_undefined(E,V*); int napi_create_double(E,double,V*); int napi_create_function(E,const char*,size_t,V(*)(E,I),void*,V*); int napi_set_named_property(E,V,const char*,V);
static V run(E e, I i) { size_t n = 1; V f, u, x, r; napi_get_cb_info(e, i, &n, &f, 0, 0); napi_get_undefined(e, &u); napi_create_double(e, 7, &x); if (napi_call_function(e, u, f, 1, &x, &r)) return 0; return r; }
__attribute__((visibility("default"))) V napi_register_module_v1(E e, V x) { V f; napi_create_function(e, "run", (size_t)-1, run, 0, &f); napi_set_named_property(e, x, "run", f); return x; }
