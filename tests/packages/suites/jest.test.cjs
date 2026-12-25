const sum=(a,b)=>a+b;describe('sum',()=>{beforeEach(()=>{});test('adds',()=>{expect(sum(1,2)).toBe(3);expect({a:[1,{b:2}]}).toEqual({a:[1,{b:2}]})});test('mock',async()=>{const f=jest.fn(x=>x*2);f(2);expect(f).toHaveBeenCalledWith(2);await expect(Promise.reject(new Error('n'))).rejects.toThrow('n')});test('snap',()=>{expect({x:1}).toMatchInlineSnapshot(`
{
  "x": 1,
}
`)});test('fails',()=>{expect([1,2]).toEqual([1,3])})});
