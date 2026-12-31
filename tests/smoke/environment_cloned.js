// process.env in what is cloned: v8.serialize() refuses it as a host object, messages take it as a plain one.
'use strict';
const v8 = require('v8'), util = require('util'), { MessageChannel, receiveMessageOnPort } = require('worker_threads'); for (const k of Object.keys(process.env)) delete process.env[k]; process.env.A = '1';
const t = (n, f) => { try { console.log(n, f()); } catch (e) { console.log(n, e.name, e.constructor.name, e.code, e.message); } };
const e = process.env;
t('v8', () => v8.serialize(e)); t('in', () => v8.serialize({ a: [e] })); t('spread', () => v8.deserialize(v8.serialize({ ...e }))); t('inherits', () => v8.deserialize(v8.serialize(Object.create(e))));
t('Serializer', () => { const s = new v8.Serializer(); s.writeHeader(); s.writeValue(e); return s.releaseBuffer(); });
t('own', () => { class S extends v8.Serializer { _writeHostObject(o) { console.log('host', o === e); this.writeUint32(7); } } const s = new S(); s.writeHeader(); s.writeValue([e, e]); return s.releaseBuffer(); });
t('clone', () => structuredClone(e)); t('clone in', () => structuredClone({ e, b: [e] }));
t('port', () => { const { port1, port2 } = new MessageChannel(); port1.postMessage({ e }); return receiveMessageOnPort(port2); });
t('proxy', () => v8.serialize(new Proxy({}, {}))); t('proxy of it', () => v8.serialize(new Proxy(e, {}))); t('clone proxy of it', () => structuredClone(new Proxy(e, {})));
