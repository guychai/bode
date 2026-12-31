'use strict';
// What the machine says about names: /etc/hosts, /etc/resolv.conf and /etc/services.
const { isIP } = require('internal/net');
const read = (path) => { const text = sys.readFileText(path); return typeof text === 'string' ? text : ''; };
/** The lines of a file, without those that are only a comment: most are, in some of these files. */
const lines = (path) => read(path).split('\n').filter((line) => line !== '' && line[0] !== '#' && line[0] !== ';');
const fields = (line) => line.replace(/#.*/, '').trim().split(/\s+/);

/** [address, name, ...aliases] of each line of the hosts file. */
const hosts = () => lines('/etc/hosts').map(fields).filter((line) => line.length > 1 && isIP(line[0]) !== 0);
/** Whether a name has the addresses of all its lines in the hosts file, or only that of the first (host.conf(5)). */
const allOfHosts = () => /^\s*multi\s+on\b/m.test(read('/etc/host.conf'));

/** { servers: [[ip, port]], search, ndots, timeout (ms), attempts } */
function resolvConf() {
  const out = { servers: [], search: [], ndots: 1, timeout: 5000, attempts: 2 };
  for (const line of lines('/etc/resolv.conf')) {
    const [key, ...values] = line.replace(/[#;].*/, '').trim().split(/\s+/);
    if (key === 'nameserver' && isIP(values[0] ?? '') !== 0) out.servers.push([values[0], 53]);
    else if (key === 'domain' || key === 'search') out.search = values.filter((v) => v !== '.');
    else if (key === 'options') {
      for (const option of values) {
        const [name, value] = option.split(':');
        const n = Number(value);
        if (!Number.isInteger(n)) continue;
        if (name === 'ndots') out.ndots = Math.min(n, 15);
        else if (name === 'timeout') out.timeout = Math.max(1, Math.min(n, 30)) * 1000;
        else if (name === 'attempts') out.attempts = Math.max(1, Math.min(n, 5));
      }
    }
  }
  if (out.servers.length === 0) out.servers.push(['127.0.0.1', 53]);
  return out;
}

/** The name of a TCP service, or the port as text. */
function serviceName(port) {
  for (const line of lines('/etc/services')) {
    const [name, where] = fields(line);
    if (where === `${port}/tcp`) return name;
  }
  return `${port}`;
}
module.exports = { hosts, allOfHosts, resolvConf, serviceName };
