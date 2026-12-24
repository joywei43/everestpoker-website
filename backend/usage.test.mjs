// Cloudflare use: repeated screen refreshes must not read the whole tournament again, and changes must still show at once.
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import worker from './worker.mjs';
import { cageMoney } from './operation.mjs';
import { staffSql } from './create-staff.mjs';
import * as C from '../tournament/core.js';

const sql = new DatabaseSync(':memory:');
sql.exec(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'));
let log = [];
const stmt = (q) => { let a = []; return { bind(...v) { a = v; return this; }, async first() { log.push(q); return sql.prepare(q).get(...a) || null; }, async all() { log.push(q); return { results: sql.prepare(q).all(...a) }; },
  async run() { const p = sql.prepare(q); if (/^\s*SELECT|RETURNING/i.test(q)) return { results: p.all(...a), meta: { changes: 0 } }; const r = p.run(...a); return { results: [], meta: { changes: Number(r.changes) } }; } }; };
const DB = { prepare: stmt, async batch(l) { sql.exec('BEGIN'); try { const o = []; for (const s of l) o.push(await s.run()); sql.exec('COMMIT'); return o; } catch (e) { sql.exec('ROLLBACK'); throw e; } } };
const env = { DB, ADMIN_PASSWORD: 'x', MASTER_USERS: 'Boss' };
const raw = (path, method = 'GET', data, token) => worker.fetch(new Request('https://api.test' + path, { method, headers: { Origin: 'https://everestpokerroom.com', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, ...(data ? { body: JSON.stringify(data) } : {}) }), env);
const call = async (...a) => { const res = await raw(...a); return { status: res.status, body: await res.json() }; };
sql.exec(await staffSql(['Boss:boss-pass']));
const boss = (await call('/login', 'POST', { username: 'Boss', password: 'boss-pass' })).body.token;
for (let i = 1; i <= 4; i++) sql.prepare("INSERT INTO members(member_no,surname,nickname,status,created_at,updated_at) VALUES(?,?,?,'active',0,0)").run('EV-00000' + i, 'P' + i, 'N' + i);

const id = (await call('/tournament/create', 'POST', { name: 'Use', day: C.manilaDay(Date.now()), config: { ...C.defaultConfig(), buyin: { contrib: 900, fee: 100, stack: 10000 } } }, boss)).body.id;
const buy = (no) => call(`/tournament/${id}/register`, 'POST', { action: 'buyin', member_no: no, method: 'cash' }, boss);
assert.equal((await buy('1')).status, 200);
const lists = () => log.filter((q) => /^SELECT .* FROM (tourney_entries|tourney_tx|tourney_events|tickets) /.test(q)).length;
const staff = async () => (await call('/tournament/' + id, 'GET', null, boss)).body, tv = async () => (await call('/tournament/public?id=' + id)).body;

// A second refresh with no change reads none of the lists; staff page, TV and Telegram share them.
assert.equal((await staff()).entries.length, 1); await tv(); await call('/tournament/notify');
log = []; const a = await staff(), b = await tv(); await call('/tournament/notify');
assert.equal(lists(), 0, 'no change: lists not read again'); assert.equal(a.entries.length, 1); assert.equal(b.stats.entries, 1);
// A change shows on the very next refresh everywhere.
assert.equal((await buy('2')).status, 200);
assert.equal((await staff()).entries.length, 2); assert.equal((await tv()).stats.entries, 2);
// A change that leaves the version alone (member merge) shows after 20 seconds at most.
sql.prepare("UPDATE tourney_entries SET member_no='EV-000003' WHERE tourney_id=? AND member_no='EV-000002'").run(id);
const real = Date.now; Date.now = () => real() + 21000;
assert.ok((await staff()).entries.some((e) => e.member_no === 'EV-000003')); Date.now = real;

// The operation report goes by the date index, and still works without it.
const put = sql.prepare("INSERT INTO cage_docs(coll,id,data,version,rev,updated) VALUES('entries',?,?,1,?,0)");
for (let i = 0; i < 300; i++) put.run('u' + i, JSON.stringify({ type: 'buyin', amount: 100, player: 'x', date: i < 290 ? '2026-11-20' : '2026-12-20', createdAt: '2026-12-20T10:00:00Z' }), 100000 + i);
log = []; assert.equal((await cageMoney(env, '2026-12-20', '2026-12-20'))['2026-12-20'].buy_in, 1000);
const q = log.find((x) => /buyin/.test(x)); assert.match(q, /INDEXED BY cage_entries_date/);
assert.match(sql.prepare('EXPLAIN QUERY PLAN ' + q).all('2026-12-20', '2026-12-20').map((x) => x.detail).join(), /SEARCH cage_docs USING INDEX cage_entries_date/);
sql.exec('DROP INDEX cage_entries_date');
assert.equal((await cageMoney(env, '2026-12-20', '2026-12-20'))['2026-12-20'].buy_in, 1000, 'works without the index');

assert.equal((await raw('/state', 'OPTIONS')).headers.get('Access-Control-Max-Age'), '7200', 'browsers keep the permission check for 2 hours');
console.log('PASS usage: unchanged tournaments not read again, changes show at once, date index used, preflight kept');
