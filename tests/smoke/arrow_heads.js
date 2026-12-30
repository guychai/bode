// What functions in the head of an arrow function see that is called where it stands.
const show = (...v) => console.log(...v);
show(((a, g = () => a) => g())(4));
show(((a, g = () => { return a; }) => { return g(); })(4));
show(((a, { g = function () { return a; } }) => g())(4, {}));
show(((a, [g = () => b], b = 3) => g())(4, []));
show(((a, g = class { static x = a; m() { return a; } }) => [g.x, new g().m()])(4));
show(((a) => ((b, g = (c, h = () => a + b + c) => h()) => g(100))(10))(1));
show(!((a, g = () => a++) => { g(); return a - 5; })(4));
show(((...[a, g = () => a]) => g())(4));
var t = ((a, g = () => a) => g)`x`;
show(t()[0]);
(async (a, g = () => a) => g())(4).then(show);
(async function () { show(await ((a, g = async () => a) => g())(5)); })();
