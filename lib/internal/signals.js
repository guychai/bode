'use strict';
// Signal listeners on `process`. Delivery needs sys.signals (a signalfd), added with child_process.
module.exports = {
  attach(target) {
    const watch = sys.watchSignal;
    if (!watch) return;
    const { signals } = require('internal/constants').os;
    const loop = require('internal/loop');
    const active = new Map(); // name -> { fd, wrap }
    const isSignal = (e) => typeof e === 'string' && Object.hasOwn(signals, e);
    const listen = (type, wrap) => {
      const fd = type === 'SIGKILL' || type === 'SIGSTOP' ? -22 : watch(signals[type]); // EINVAL: nobody can catch these
      if (fd < 0) throw new (require('internal/errors').ErrnoException)(fd, 'uv_signal_start');
      const entry = { fd, wrap, more: 0 };
      active.set(type, entry);
      const buf = new Uint8Array(128);
      loop.watchFd(fd, 1, () => { while (active.get(type) === entry && (sys.read(fd, buf, 0, 128, -1) === 128 || (entry.more > 0 && entry.more-- > 0))) loop.makeCallbackIn(wrap, target.emit, target, type, type, signals[type]); }, false, true);
    };
    target.on('newListener', (type) => {
      if (!isSignal(type) || active.has(type)) return;
      if (type === 'SIGUSR1') require('internal/inspector/hooks').signalTaken?.();
      if (type === 'SIGPROF' && require.loaded['internal/inspector/server'] && require('internal/inspector/server').isListening()) target.emitWarning('process.on(SIGPROF) is reserved while debugging');
      listen(type, new (require('internal/async_hooks').AsyncWrap)('SIGNALWRAP'));
    });
    // the system keeps a signal only once until it is read, but the program may send it to itself several times
    const { kill } = sys;
    sys.kill = (pid, signal) => {
      if (pid === sys.ids()[0]) for (const [type, entry] of active) if (signals[type] === signal && sys.read(entry.fd, new Uint8Array(128), 0, 128, -1) === 128) entry.more++;
      return kill(pid, signal);
    };
    require('internal/moment').holds({ renew() { for (const [type, { wrap }] of [...active]) listen(type, wrap); } });
    target.on('removeListener', (type) => {
      const { fd, wrap } = active.get(type) ?? {};
      if (fd === undefined || target.listenerCount(type) > 0) return;
      active.delete(type);
      loop.unwatchFd(fd);
      sys.unwatchSignal(signals[type], fd);
      wrap.destroy();
    });
  },
};
