'use strict';
// EventTarget: who is called when listeners add, remove and dispatch, and what an Event is
const t = new EventTarget(), log = [];
const say = (...a) => log.push(a.join(' '));
const one = (e) => say('one', e.type, e.eventPhase, e.target === t, e.currentTarget === t);
t.addEventListener('x', one);
say(t.dispatchEvent(new Event('x')));
t.addEventListener('y', function f() { say('y once'); t.addEventListener('y', () => say('y added')); }, { once: true });
t.dispatchEvent(new Event('y')); t.dispatchEvent(new Event('y'));
const gone = () => say('gone');
t.addEventListener('z', () => { say('z'); t.removeEventListener('z', gone); });
t.addEventListener('z', gone); t.addEventListener('z', () => say('last'));
t.dispatchEvent(new Event('z')); t.dispatchEvent(new Event('z'));
t.addEventListener('s', (e) => { say('s1'); e.stopImmediatePropagation(); }); t.addEventListener('s', () => say('s2'));
t.dispatchEvent(new Event('s'));
t.addEventListener('p', (e) => { e.preventDefault(); say(e.defaultPrevented, e.returnValue); });
say(t.dispatchEvent(new Event('p')), t.dispatchEvent(new Event('p', { cancelable: true })));
t.addEventListener('q', (e) => { e.preventDefault(); }, { passive: true });
say(t.dispatchEvent(new Event('q', { cancelable: true })));
const again = new Event('r');
t.addEventListener('r', () => { try { t.dispatchEvent(again); } catch (e) { say(e.code); } });
t.dispatchEvent(again); t.dispatchEvent(again);
say(again.eventPhase, again.currentTarget, again.target === t, again.composedPath().length);
t.addEventListener('h', { handleEvent(e) { say('object', e.type, this.handleEvent.length); } });
t.dispatchEvent(new CustomEvent('h', { detail: 1 }));
for (const f of [() => t.dispatchEvent({ type: 'x' }), () => t.dispatchEvent(), () => Object.create(Event.prototype).type, () => EventTarget.prototype.dispatchEvent.call({}, again),
  () => Object.getOwnPropertyDescriptor(Event.prototype, 'type').get.call(5)]) { try { say(f()); } catch (e) { say(e.name, e.code, e.message); } }
class Mine extends Event { constructor() { super('mine'); this.own = 1; } get defaultPrevented() { return true; } }
say(t.dispatchEvent(new Mine()), Object.keys(new Mine()), new Event('x').isTrusted);
const c = new AbortController(); c.signal.onabort = (e) => say('abort', e.isTrusted, e.type); c.signal.addEventListener('abort', () => say('second')); c.abort(); c.abort();
for (let i = 0; i < 500; i++) t.dispatchEvent(new Event('x'));
say(log.length);
console.log(log.filter((l, i) => i < 60 || i > log.length - 2).join('\n'));
