import {describe,it,expect,vi} from 'vitest';describe('v',()=>{it('ok',()=>{const f=vi.fn();f(1);expect(f).toHaveBeenCalledOnce()});it('snap',()=>expect({a:1}).toMatchInlineSnapshot(`
  {
    "a": 1,
  }
`))});
