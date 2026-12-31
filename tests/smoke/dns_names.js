// Names that stand for an address, also with digits of other scripts: a lookup finds the address that a URL shows.
const dns = require('dns/promises'), net = require('net');
(async () => {
  for (const name of ['127.1', '0x7f.1', '2130706433', '0177.0.0.1', '\u246027.0.0.1', '127\u30020\u30020\u30021', '1.2.3']) {
    console.log(name, net.isIP(name), new URL(`http://${name}`).hostname, await dns.lookup(name).then((found) => found.address, (err) => err.code));
  }
  for (const name of ['127.0.0.1\0.example', 'localhost\0']) try { await dns.lookup(name); } catch (err) { console.log(err.code); }
})();
