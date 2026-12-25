'use strict';
// Virtual descriptors: numbers no real descriptor has, standing for a VirtualFileHandle.
const VFS_FD_MASK = 0x40000000;
let nextFd = 0;
const open = new Map();
class VirtualFD {
  constructor(fd, entry) { this.fd = fd; this.entry = entry; }
}
module.exports = {
  VFS_FD_MASK, VirtualFD,
  openVirtualFd(entry) { const fd = VFS_FD_MASK | nextFd++; open.set(fd, new VirtualFD(fd, entry)); return fd; },
  getVirtualFd: (fd) => open.get(fd),
  closeVirtualFd: (fd) => open.delete(fd),
};
