'use strict';
// node:sqlite
const { Database, Statement } = require('internal/sqlite');

const constants = {};
const define = (names, first) => names.split(' ').forEach((name, i) => Object.defineProperty(constants, `SQLITE_${name}`, { __proto__: null, value: first + i, enumerable: true }));
define('CHANGESET_OMIT CHANGESET_REPLACE CHANGESET_ABORT', 0);
define('CHANGESET_DATA CHANGESET_NOTFOUND CHANGESET_CONFLICT CHANGESET_CONSTRAINT CHANGESET_FOREIGN_KEY', 1);
define('OK DENY IGNORE', 0);
define(`CREATE_INDEX CREATE_TABLE CREATE_TEMP_INDEX CREATE_TEMP_TABLE CREATE_TEMP_TRIGGER CREATE_TEMP_VIEW CREATE_TRIGGER CREATE_VIEW DELETE DROP_INDEX DROP_TABLE DROP_TEMP_INDEX DROP_TEMP_TABLE DROP_TEMP_TRIGGER ${
  ''}DROP_TEMP_VIEW DROP_TRIGGER DROP_VIEW INSERT PRAGMA READ SELECT TRANSACTION UPDATE ATTACH DETACH ALTER_TABLE REINDEX ANALYZE CREATE_VTABLE DROP_VTABLE FUNCTION SAVEPOINT`, 1);
define('COPY', 0);
define('RECURSIVE', 33);

const { Session } = require('internal/sqlite_session');
const { backup } = require('internal/sqlite_backup');
module.exports = { Database, DatabaseSync: Database, Statement, StatementSync: Statement, Session, constants, backup };
