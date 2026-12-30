// What children.js starts with fork().
'use strict';
process.send([process.getuid(), process.geteuid(), process.getgid(), process.getgroups().join()]);
