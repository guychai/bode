// What a Map or Set says when the method that would fill it is no function.
const t = (f) => { try { f(); console.log('fine'); } catch (e) { console.log(String(e)); } };
class More extends Map {} const add = Map.prototype.set, sadd = Set.prototype.add, wadd = WeakSet.prototype.add;
for (const v of [undefined, null, 5, 'x', {}, [1]]) { Map.prototype.set = v; t(() => new Map([[1, 2]])); t(() => new More([[1, 2]])); t(() => new Map()); t(() => new Map([])); } Map.prototype.set = add;
Set.prototype.add = 7; t(() => new Set([1])); Set.prototype.add = sadd; WeakSet.prototype.add = null; t(() => new WeakSet([{}])); WeakMap.prototype.set = Symbol('q'); t(() => new WeakMap([[{}, 1]]));
