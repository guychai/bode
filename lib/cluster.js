'use strict';
// A worker of a cluster is a process that was started with this variable set.
module.exports = require(process.env.NODE_UNIQUE_ID ? 'internal/cluster/child' : 'internal/cluster/primary');
