'use strict';
// Objects of the library that hold memory, a thread or a descriptor outside of the heap, for heap snapshots: there each has a node of its own, under the
// name that it has in Node, so that one sees what keeps it. Only what is there has one; what Node writes in C++ and this library in JavaScript shows as plain objects.
const kinds = [];
/** `describe` gets each living object that inherits from `prototype`, and gives its node, or undefined: [name, bytes, edge, target, edge, target...]. A target is
 *  another node or a value of the heap. `keeps`: such an object lives on when nothing in the heap has it, and is in the list of those that the environment holds. */
const register = (prototype, describe, keeps = false) => { kinds.push({ prototype, describe, keeps }); };

/** All nodes for sys.heapSnapshot(), the environment first: [name, bytes, object that stands for it, edge, target...], where a number is the place of another node. */
function nodes() {
  const environment = [], rows = [environment], list = [], realms = [];
  const add = ([name, bytes, ...edges], object, row = []) => {
    const at = row === environment ? 0 : rows.push(row) - 1;
    row.push(name, bytes, object);
    for (let i = 0; i < edges.length; i += 2) row.push(edges[i], Array.isArray(edges[i + 1]) ? add(edges[i + 1]) : edges[i + 1]);
    return at;
  };
  kinds.forEach(({ prototype, describe, keeps }, i) => {
    for (const object of sys.objectsUnder(prototype, i > 0)) {
      const node = describe(object);
      if (node === undefined) continue;
      const at = add(node, object);
      if (node[0] === 'Node / ShadowRealm') realms.push(at); else if (keeps) list.push(at);
    }
  });
  const each = (all) => all.flatMap((at, i) => [i, at]);
  add(['Node / Environment', 0, 'cleanup_queue', ['Node / CleanupQueue', 0], 'isolate_data', ['Node / IsolateData', 0],
    'principal_realm', ['Node / PrincipalRealm', 0, 'process_object', process, 'base_object_list', ['Node / BaseObjectList', 0, ...each(list)]],
    ...(realms.length > 0 ? ['shadow_realms', ['Node / shadow_realms', 0, ...each(realms)]] : [])], undefined, environment);
  return rows;
}
module.exports = { register, nodes };
