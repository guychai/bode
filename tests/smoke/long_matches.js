// Patterns that go round many times over long texts: they end, with the matches of Node, and the stack of the matcher has a limit.
const t = (n, f) => { let r; try { r = f(); } catch (e) { r = `${e.name}: ${e.message}`; } console.log(n, JSON.stringify(r)); };
const a = 'a'.repeat(1e6);
for (const [n, p] of [['choice', /^(?:a|b)*$/], ['lazy', /^(?:a|b)*?$/], ['look', /^(?:(?=a)a)*$/], ['not', /^(?:(?!b)a)*$/], ['classes', /^(?:\w|\d)*b?$/]]) t(n, () => p.test(a));
t('captures', () => /^(?:(?=(a))a|(b))*$/.exec(a).slice(1));
t('given back', () => /^(?:a|b)*?(ab)$/.exec(a + 'b').slice(1));
t('replaced', () => a.replace(/^(?:a|x)+/, '').length);
t('none, often', () => [/(?:){1000000000}/.test(''), /x(?:(?:)){1000000000,}y/.test('xy'), /(?:){0,5}?z/.exec('z').index]);
t('empty, often', () => /(?:a?){100000000}/.test(''));
t('and after it', () => [/(?:a?){3}/.exec('aab')[0], /(?:a|b)+/.exec('xabx')[0]]);
// what a lookahead has captured is taken back with it, and its choices are not taken again
t('atomic', () => [/(?=(a+))a*b\1/.exec('baaabac'), /(?=(a+))\1b/.exec('aaab'), /(?:(?=(a|ab))\1)+c/.exec('aabac'), /(?:(?=(\w+?))\1|(x))*y/.exec('abxy'), /(?:(?!(a)b)\w)+/.exec('acaab')]);
console.log(process.resourceUsage().maxRSS < 700000);
