const whole = arguments.callee.toString(); // (before anything strict)
// Source texts, names and tags with halves of surrogate pairs in them, and replacement texts with many names that do not end.
const vm = require('node:vm');
const esc = (s) => typeof s === 'string' ? s.replace(/[^ -~]/g, (c) => `<${c.charCodeAt(0).toString(16)}>`) : String(s);
const show = (name, f) => { let r; try { r = f(); } catch (e) { r = `${e.name}: ${e.message}`; } console.log(name, esc(r)); };

const lone = '\ud800', back = '\udc00', pair = '\u{1f600}';
show('Function', () => new Function(`return "${lone}"`).toString());
show('its value', () => new Function(`return "${lone}"`)());
show('eval', () => (0, eval)(`(function f() { return "${back}x${lone}" })`).toString());
show('arrow', () => (0, eval)(`() => "${pair}${lone}é"`).toString());
show('class', () => (0, eval)(`(class { a = "${lone}${lone}" })`).toString());
show('method', () => (0, eval)(`({ m() { return "${back}${lone}" } })`).m.toString());
show('compileFunction', () => vm.compileFunction(`return "${lone}"`, ['a', 'b']).toString());
show('module', () => /^.*/.exec(whole)[0]);
show('sound', () => new Function(`return "é${pair}"`).toString());
show('template', () => (0, eval)(`((x) => x.raw[0])\`${lone}\``));
// the columns behind such a half
show('column', () => { try { (0, eval)(`"${lone}é"; undefined.x`); } catch (e) { return /:(\d+:\d+)\)/.exec(e.stack)[1]; } });
show('tag', () => String({ [Symbol.toStringTag]: `a${lone}b` }));
show('empty tag', () => String({ [Symbol.toStringTag]: '' }));
show('long tag', () => String({ [Symbol.toStringTag]: 'a'.repeat(2 ** 29 - 24) }).length);

show('names', () => {
  const n = process.env.BODE_GC ? 2e4 : 2e5, text = '$<'.repeat(n), begun = Date.now();
  const right = 'xay'.replace(/(?<n>a)/, text) === `x${text}y` && 'xay'.replace(/(?<n>a)|(b)/, `${text}>`).length === 2;
  return `${right}${Date.now() - begun > 8000 ? ' slow' : ''}`;
});
show('names of all kinds', () => 'xay'.replace(/(?<n>a)/, '[$<n>$<m>$<$<n>$1$2$<n'));
show('without names', () => 'xay'.replace(/(a)/, '[$<n>$<$1'));
show('arguments', () => Math.max.apply(null, { length: 3, 0: 1, 1: '7', 2: { valueOf: () => 5 } }));
