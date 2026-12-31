// Bodies of responses and requests get their stream when somebody asks for it: nobody may see that.
(async () => {
  const r = new Response('text');
  console.log(r.bodyUsed, r.body.locked, r.body === r.body, await r.text(), r.bodyUsed, r.body.locked);
  console.log(await r.text().catch((e) => e.message));
  const s = new Response('one'), t = s.clone();
  console.log(await s.text(), t.bodyUsed, await t.text(), t.bodyUsed);
  const q = new Request('http://localhost/', { method: 'POST', body: new Uint8Array([104, 105]) });
  const q2 = new Request(q);
  console.log(q.bodyUsed, q2.bodyUsed, await q2.text(), q2.bodyUsed);
  const reader = new Response('abc').body.getReader();
  console.log((await reader.read()).value, (await reader.read()).done);
  const locked = new Response('abc'); locked.body.getReader();
  console.log(locked.bodyUsed, await locked.text().catch((e) => e.message));
  try { locked.clone(); } catch (e) { console.log(e.name); }
  for (const [name, body] of [['none', null], ['empty', ''], ['search', new URLSearchParams({ a: 1 })], ['blob', new Blob(['b'], { type: 'x/y' })], ['view', new DataView(new ArrayBuffer(2), 1)], ['object', { toString() { return 'own'; } }], ['number', 5]]) {
    const v = new Response(body);
    console.log(name, v.headers.get('content-type'), v.body === null, v.bodyUsed, [...await v.bytes()], v.bodyUsed);
  }
  const f = new FormData(); f.append('k', 'v');
  const v = new Response(f); console.log(v.headers.get('content-type').slice(0, 30), (await v.formData()).get('k'));
  for (const m of [() => FormData.prototype.get.call({}, 'k'), () => FormData.prototype.get.call(null, 'k')]) { try { m(); } catch (e) { console.log(e.name, e.message); } }
  const cancelled = new Response('abc'); await cancelled.body.cancel(); console.log(cancelled.bodyUsed);
})();
