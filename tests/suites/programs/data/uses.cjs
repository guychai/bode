// Libraries for databases, with SQLite, with PostgreSQL as WebAssembly over real sockets, and with small servers of our own that speak Redis's and MySQL's protocols.
require('reflect-metadata');
const net = require('net'), { DatabaseSync } = require('node:sqlite');
const failed = async (f) => { try { await f(); return 'no error'; } catch (e) { return [e.name, e.code, e.message.split('\n')[0]]; } };
const listen = (s) => new Promise((r) => s.listen(0, '127.0.0.1', () => r(s.address().port)));
const PORT = 20000 + (process.pid % 20000);
async function postgres() {
  const { PGlite } = await import('@electric-sql/pglite'), { PGLiteSocketServer } = await import('@electric-sql/pglite-socket');
  const db = await PGlite.create(), s = new PGLiteSocketServer({ db, port: PORT, host: '127.0.0.1' });
  await s.start();
  return { config: { host: '127.0.0.1', port: PORT, user: 'postgres', database: 'postgres' }, async end() { await s.stop(); await db.close(); } };
}
/** The commands of Redis that the clients need. */
function redis() {
  const data = new Map(), subs = new Map();
  return net.createServer((c) => {
    let buf = Buffer.alloc(0); let queued = null;
    const w = (v) => (v === null ? '$-1\r\n' : typeof v === 'number' ? `:${v}\r\n` : v instanceof Error ? `-${v.message}\r\n` : Array.isArray(v) ? `*${v.length}\r\n${v.map(w).join('')}` : v.ok ? `+${v.ok}\r\n` : `$${Buffer.byteLength(v)}\r\n${v}\r\n`);
    const run = (name, a) => { switch (name) {
      case 'PING': return { ok: 'PONG' }; case 'SET': data.set(a[0], a[1]); return { ok: 'OK' }; case 'GET': return data.get(a[0]) ?? null; case 'DEL': return a.filter((k) => data.delete(k)).length;
      case 'INCR': { const n = Number(data.get(a[0]) ?? 0) + 1; data.set(a[0], String(n)); return n; } case 'LPUSH': { const l = data.get(a[0]) ?? []; l.unshift(...a.slice(1)); data.set(a[0], l); return l.length; }
      case 'LRANGE': return data.get(a[0]) ?? []; case 'HSET': { const h = data.get(a[0]) ?? {}; for (let i = 1; i < a.length; i += 2) h[a[i]] = a[i + 1]; data.set(a[0], h); return (a.length - 1) / 2; } case 'HGETALL': return Object.entries(data.get(a[0]) ?? {}).flat();
      case 'SUBSCRIBE': subs.set(a[0], c); return ['subscribe', a[0], 1]; case 'PUBLISH': subs.get(a[0])?.write(w(['message', ...a])); return subs.has(a[0]) ? 1 : 0; case 'INFO': return 'redis_version:7.0.0\r\nloading:0'; case 'CLIENT': case 'SELECT': case 'QUIT': return { ok: 'OK' };
      default: return new Error(`ERR unknown command '${name}'`); } };
    c.on('error', () => {}).on('data', (d) => {
      buf = Buffer.concat([buf, d]);
      for (;;) {
        let at = 0; const line = () => { const e = buf.indexOf('\r\n', at); if (e < 0) return null; const t = buf.toString('latin1', at, e); at = e + 2; return t; };
        const head = line(); if (head === null) return; const args = [];
        for (let i = 0; i < Number(head.slice(1)); i++) { const l = line(); if (l === null || buf.length < at + Number(l.slice(1)) + 2) return; args.push(buf.toString('utf8', at, at += Number(l.slice(1)))); at += 2; }
        buf = buf.subarray(at); const name = args[0].toUpperCase(), rest = args.slice(1);
        if (name === 'MULTI') { queued = []; c.write('+OK\r\n'); } else if (name === 'EXEC') { c.write(w(queued.map((q) => run(...q)))); queued = null; } else if (queued) { queued.push([name, rest]); c.write('+QUEUED\r\n'); } else c.write(w(run(name, rest)));
        if (name === 'QUIT') c.end();
      }
    });
  });
}
const uses = {
  async typeorm({ DataSource, EntitySchema, Like }) {
    const User = new EntitySchema({ name: 'User', columns: { id: { type: Number, primary: true, generated: true }, name: { type: String, unique: true }, at: { type: Date, nullable: true } }, relations: { posts: { type: 'one-to-many', target: 'Post', inverseSide: 'user', cascade: true } } });
    const Post = new EntitySchema({ name: 'Post', columns: { id: { type: Number, primary: true, generated: true }, title: { type: String } }, relations: { user: { type: 'many-to-one', target: 'User' } } });
    const d = await new DataSource({ type: 'sqljs', entities: [User, Post], synchronize: true }).initialize(), u = d.getRepository('User');
    await u.save([{ name: 'ann', at: new Date(0), posts: [{ title: 'p1' }, { title: 'p2' }] }, { name: 'bob' }]);
    const r = [await u.find({ where: { name: Like('a%') }, relations: { posts: true } }), await d.createQueryBuilder('User', 'u').leftJoin('u.posts', 'p').select('u.name', 'n').addSelect('count(p.id)', 'c').groupBy('u.id').orderBy('c').getRawMany(), await failed(() => u.save({ name: 'bob' })), await d.transaction(async (m) => m.count('Post'))];
    await d.destroy(); return r;
  },
  async knex(knex) {
    const { PGlite } = {}, p = await postgres(), k = knex({ client: 'pg', connection: p.config, pool: { min: 0, max: 1 } }); void PGlite;
    await k.schema.createTable('t', (t) => { t.increments(); t.string('a').notNullable(); t.jsonb('j'); t.timestamp('at').defaultTo('2020-01-01'); });
    const r = [await k('t').insert([{ a: 'x', j: { b: [1] } }, { a: 'y' }]).returning('id'), await k('t').where('a', 'x').first(), await k.transaction(async (x) => { await x('t').insert({ a: 'z' }); throw new Error('back'); }).catch((e) => e.message), await k('t').count(), await failed(() => k('nope').select())];
    const rows = []; for await (const x of k('t').select('a').stream()) rows.push(x); r.push(rows);
    await k.destroy(); await p.end(); return r;
  },
  async pg({ Client, Pool, types }) {
    const p = await postgres(), c = new Client(p.config); await c.connect(); const notes = []; c.on('notice', (n) => notes.push(n.message));
    const r = [(await c.query('select $1::int a, $2::text[] b, now() > \'2020-01-01\' c, 1.5::float8 d, \'\\x0102\'::bytea e, 12345678901234567890::numeric f', [1, ['x', 'y']])).rows, await failed(() => c.query('select nope')), (await c.query({ text: 'select 1 as x', rowMode: 'array' })).rows, (await c.query({ name: 'named', text: 'select $1::text', values: ['q'] })).rows];
    await c.query("do $$ begin raise notice 'hello'; end $$"); await c.end(); const pool = new Pool({ ...p.config, max: 1 }); r.push((await Promise.all([1, 2, 3].map((i) => pool.query('select $1::int i', [i])))).map((x) => x.rows[0].i), notes, typeof types.getTypeParser(20)); await pool.end(); await p.end(); return r;
  },
  async postgres(client) { const p = await postgres(), sql = client({ ...p.config, max: 1 }); const r = [await sql`select ${1}::int as a, ${sql.json({ b: 1 })} as j`, await sql.begin(async (s) => { await s`create table t(a int)`; await s`insert into t ${s([{ a: 1 }, { a: 2 }])}`; return s`select sum(a) from t`; }), await failed(() => sql`select nope`)]; const got = []; await sql`select generate_series(1, 5) x`.cursor(2, (x) => { got.push(x.length); }); await sql.end(); await p.end(); return [r.map((x) => [...x]), got]; },
  async sequelize({ Sequelize, DataTypes, Op }) {
    const p = await postgres(), s = new Sequelize({ dialect: 'postgres', host: p.config.host, port: p.config.port, username: 'postgres', database: 'postgres', logging: false, pool: { max: 1 } });
    const U = s.define('u', { name: { type: DataTypes.STRING, unique: true, validate: { len: [2, 9] } }, tags: DataTypes.JSONB }, { timestamps: false }), P = s.define('p', { t: DataTypes.TEXT }, { timestamps: false }); U.hasMany(P); P.belongsTo(U);
    await s.sync(); await U.create({ name: 'ann', tags: { a: 1 }, ps: [{ t: 'x' }] }, { include: [P] }); await U.bulkCreate([{ name: 'bob' }, { name: 'cy' }]);
    const r = [(await U.findAll({ where: { name: { [Op.like]: 'a%' } }, include: P })).map((x) => x.toJSON()), await U.count(), await failed(() => U.create({ name: 'x' })), await failed(() => U.create({ name: 'bob' }))]; await s.close(); await p.end(); return r;
  },
  async kysely({ Kysely, PostgresDialect, sql }) { const p = await postgres(), k = new Kysely({ dialect: new PostgresDialect({ pool: new (require('pg').Pool)({ ...p.config, max: 1 }) }) }); await k.schema.createTable('t').addColumn('a', 'integer').execute(); await k.insertInto('t').values([{ a: 1 }, { a: 2 }]).execute(); const r = [await k.selectFrom('t').select(['a', sql`a * 2`.as('b')]).where('a', '>', 1).execute(), k.selectFrom('t').selectAll().orderBy('a').compile().sql]; await k.destroy(); await p.end(); return r; },
  async 'pg-mem'({ newDb }) { const d = newDb(); d.public.none("create table t(a int primary key, b text); insert into t values (1, 'x'), (2, 'y')"); return [d.public.many('select * from t where a > 1'), await failed(() => d.public.none('insert into t values (1, null)'))]; },
  async 'sql.js'(init) { const S = await init(), d = new S.Database(); d.run('create table t(a, b)'); d.run('insert into t values (?, ?)', [1, 'x']); d.create_function('twice', (x) => x * 2); const r = [d.exec('select twice(a), b from t'), d.export().length, await failed(() => d.run('nope'))]; d.close(); return r; },
  async 'node-sqlite3-wasm'({ Database }) { const d = new Database('/tmp/w.db'); d.exec('drop table if exists t; create table t(a, b)'); d.run('insert into t values (?, ?)', [1n, Buffer.from('q')]); const r = d.all('select * from t'); d.close(); return [r, new DatabaseSync('/tmp/w.db').prepare('select count(*) n from t').get()]; },
  async drizzle() {
    const { drizzle } = require('drizzle-orm/libsql'), { sqliteTable, integer, text } = require('drizzle-orm/sqlite-core'), { eq, sql, relations } = require('drizzle-orm');
    const u = sqliteTable('u', { id: integer().primaryKey(), name: text().notNull(), j: text({ mode: 'json' }) }), db = drizzle(require('@libsql/client').createClient({ url: ':memory:' }), { schema: { u } }); void relations;
    await db.run(sql`create table u(id integer primary key, name text not null, j text)`);
    return [await db.insert(u).values([{ name: 'a', j: { x: 1 } }, { name: 'b' }]).returning(), await db.select().from(u).where(eq(u.name, 'a')), await db.query?.u?.findFirst(), await failed(() => db.insert(u).values({ id: 1, name: 'c' }))];
  },
  async mikro() {
    const { MikroORM, defineEntity, p } = require('@mikro-orm/libsql'); const A = defineEntity({ name: 'A', properties: { id: p.integer().primary(), name: p.string(), tags: p.json() } });
    const o = await MikroORM.init({ entities: [A], dbName: ':memory:', debug: false }); await o.schema.create(); const em = o.em.fork(); em.create(A, { name: 'x', tags: [1] }); await em.flush(); em.clear(); const r = await em.find(A, { name: 'x' }); r[0].name = 'y'; await em.flush(); const n = await em.count(A, { name: 'y' }); await o.close(); return [r, n];
  },
  async mongoose(m) { const s = new m.Schema({ a: { type: Number, min: 1 }, b: [{ c: String }], d: { type: Date, default: () => new Date(0) } }); s.virtual('twice').get(function () { return this.a * 2; }); const M = m.model('M', s), d = new M({ a: '4', b: [{ c: 5 }] }); const bad = new M({ a: 0 }).validateSync(); return [d.a, d.twice, d.b[0].c, d.d, bad.errors.a.message, await failed(() => m.createConnection('mongodb://127.0.0.1:1/x', { serverSelectionTimeoutMS: 200 }).asPromise().then(() => 0, (e) => { throw Object.assign(new Error(e.name), { name: e.name }); }))]; },
  async mongodb({ BSON }) { const b = BSON.serialize({ a: 1, b: new Date(5), c: BSON.Long.fromString('99999999999'), d: Buffer.from('x'), e: /a/i, f: new BSON.ObjectId('0123456789abcdef01234567') }); return [b.toString?.('hex') ?? Buffer.from(b).toString('hex'), BSON.EJSON.stringify(BSON.deserialize(b))]; },
  async nedb() { const D = require('@seald-io/nedb'), d = new D(); await d.insertAsync([{ _id: 'a', n: 1 }, { _id: 'b', n: 5, t: { u: [1, 2] } }]); await d.ensureIndexAsync({ fieldName: 'n', unique: true }); return [await d.findAsync({ n: { $gt: 2 } }), await d.updateAsync({ _id: 'a' }, { $set: { n: 9 } }, { returnUpdatedDocs: true }), await failed(() => d.insertAsync({ n: 9 }))]; },
  async level({ Level }) { const d = new Level('/tmp/level-db', { valueEncoding: 'json' }); await d.clear(); await d.batch([{ type: 'put', key: 'a', value: { x: 1 } }, { type: 'put', key: 'b', value: [2] }]); const s = d.sublevel('s'); await s.put('q', 'w'); const r = [await d.iterator({ gte: 'a' }).all(), await d.get('nope'), await s.keys().all()]; await d.close(); return r; },
  async ioredis(Redis) { const s = redis(), port = await listen(s), r = new Redis(port), sub = new Redis(port), out = []; await sub.subscribe('ch'); const got = new Promise((ok) => sub.on('message', (...a) => ok(a))); out.push(await r.set('a', 'é'), await r.get('a'), await r.incr('n'), await r.multi().incr('n').get('a').exec(), await r.pipeline().hset('h', { x: 1, y: 2 }).hgetall('h').exec(), await failed(() => r.call('NOPE')), await r.getBuffer('a'), await r.publish('ch', 'hi'), await got); r.disconnect(); sub.disconnect(); s.close(); return out; },
  async redis({ createClient }) { const s = redis(), port = await listen(s), c = createClient({ url: `redis://127.0.0.1:${port}`, RESP: 2 }); c.on('error', () => {}); await c.connect(); const out = [await c.set('a', '1'), await c.get('a'), await c.multi().incr('a').get('a').exec(), await c.lPush('l', ['x', 'y']), await c.lRange('l', 0, -1), await failed(() => c.sendCommand(['NOPE']))]; c.destroy(); s.close(); return out; },
  async 'ioredis-mock'(M) { const r = new M(); await r.zadd('z', 2, 'b', 1, 'a'); return [await r.zrange('z', 0, -1, 'WITHSCORES'), await r.eval?.('return {KEYS[1], ARGV[1]}', 1, 'k', 'v')]; },
  async mysql2(m) {
    const s = m.createServer(); const port = await new Promise((r) => { s.listen(0, '127.0.0.1', () => r(s._server.address().port)); });
    s.on('connection', (c) => { c.on('error', () => {}); c.serverHandshake({ protocolVersion: 10, serverVersion: 'ours', connectionId: 1, statusFlags: 2, characterSet: 33, capabilityFlags: 0xffffff & ~2048 }); c.on('query', (q) => { if (/nope/.test(q)) c.writeError({ code: 1064, message: 'bad' }); else c.writeTextResult([{ n: 1, t: 'é' }], [{ name: 'n', columnType: 3, characterSet: 33, columnLength: 10, flags: 0, decimals: 0, catalog: 'def', schema: 's', table: 't', orgTable: 't', orgName: 'n' }, { name: 't', columnType: 253, characterSet: 33, columnLength: 10, flags: 0, decimals: 0, catalog: 'def', schema: 's', table: 't', orgTable: 't', orgName: 't' }]); }); });
    const c = await require('mysql2/promise').createConnection({ host: '127.0.0.1', port, user: 'u' }); const r = [(await c.query('select 1'))[0], await failed(() => c.query('nope'))]; c.destroy(); s.close(); return r;
  },
  async keyv({ default: Keyv }) { const k = new Keyv(); await k.set('a', { b: 1 }, 30); const r = [await k.get('a')]; await new Promise((ok) => setTimeout(ok, 50)); return [...r, await k.get('a')]; },
  async lowdb() { const { JSONFilePreset } = await import('lowdb/node'); const d = await JSONFilePreset('/tmp/low.json', { a: [] }); await Promise.all([1, 2, 3].map((i) => d.update(({ a }) => a.push(i)))); return require('fs').readFileSync('/tmp/low.json', 'utf8'); },
  async pglite() { const { PGlite } = await import('@electric-sql/pglite'), d = await PGlite.create('/tmp/pglite'); await d.exec('create table if not exists t(a serial, b jsonb); truncate t restart identity'); await d.transaction(async (x) => { await x.query('insert into t(b) values ($1)', [{ q: 1 }]); }); const r = [(await d.query('select * from t')).rows, await failed(() => d.query('nope')), (await d.query('select version() like \'PostgreSQL%\' v')).rows]; await d.close(); return r; },
  async pouchdb() { const P = require('pouchdb-core').plugin(require('pouchdb-adapter-memory')), d = new (P.default ?? P)('x', { adapter: 'memory' }); await d.put({ _id: 'a', n: 1 }); const a = await d.get('a'); return [a.n, (await d.bulkDocs([{ _id: 'b' }, { _id: 'a' }])).map((x) => x.status ?? 'ok'), (await d.allDocs()).total_rows]; },
};
const modules = { drizzle: 0, mikro: 0, nedb: 0, lowdb: 0, pglite: 0, pouchdb: 0 };
if (process.argv[2] === '--list') console.log(Object.keys(uses).join('\n'));
else (async () => { const [, , name] = process.argv; process.on('exit', (c) => console.log('exit', c)); console.log(require('util').inspect(await uses[name](name in modules ? undefined : require(name)), { depth: 8, breakLength: 160 })); })();
