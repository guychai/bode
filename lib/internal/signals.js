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
      const fd = watch(signals[type]);
      if (fd < 0) throw require('internal/errors').uvException(fd, 'uv_signal_start');
      const entry = { fd, wrap };
      active.set(type, entry);
      const buf = new Uint8Array(128);
      loop.watchFd(fd, 1, () => { while (active.get(type) === entry && sys.read(fd, buf, 0, 128, -1) === 128) loop.makeCallbackIn(wrap, target.emit, target, type, type, signals[type]); }, false, true);
    };
    target.on('newListener', (type) => { if (isSignal(type) && !active.has(type)) listen(type, new (require('internal/async_hooks').AsyncWrap)('SIGNALWRAP')); });
    module.exports[require('internal/options').kSnapshot] = { renew() { for (const [type, { wrap }] of [...active]) listen(type, wrap); } };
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
