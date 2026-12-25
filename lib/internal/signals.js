'use strict';
// Signal listeners on `process`. Delivery needs sys.signals (a signalfd), added with child_process.
module.exports = {
  attach(target) {
    const watch = sys.watchSignal;
    if (!watch) return;
    const { signals } = require('internal/constants').os;
    const loop = require('internal/loop');
    const active = new Map();
    const isSignal = (e) => typeof e === 'string' && Object.hasOwn(signals, e);
    target.on('newListener', (type) => {
      if (!isSignal(type) || active.has(type)) return;
      const fd = watch(signals[type]);
      if (fd < 0) throw require('internal/errors').uvException(fd, 'uv_signal_start');
      active.set(type, fd);
      const buf = new Uint8Array(128);
      loop.watchFd(fd, 1, () => { while (sys.read(fd, buf, 0, 128, -1) === 128) target.emit(type, type, signals[type]); }, false);
    });
    target.on('removeListener', (type) => {
      const fd = active.get(type);
      if (fd === undefined || target.listenerCount(type) > 0) return;
      active.delete(type);
      loop.unwatchFd(fd);
      sys.unwatchSignal(signals[type], fd);
    });
  },
};
