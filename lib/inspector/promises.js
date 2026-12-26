'use strict';
const inspector = require('inspector');
const { promisify } = require('internal/util');

class Session extends inspector.Session {}
const post = promisify(inspector.Session.prototype.post);
Session.prototype.post = post;

module.exports = { ...inspector, Session };
