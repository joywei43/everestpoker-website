// Waiting list: seated players come off the list; event posters for the waiting-list pop-up.
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import worker from './worker.mjs';
import { dropSeated, seatedPlayers } from './waitguard.mjs';
import { fullLine } from './operation.mjs';
const sql = new DatabaseSync(':memory:'); sql.exec(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'));
const stmt = (q) => { let args = []; return { bind(...v) { args = v; return this; }, async first() { return sql.prepare(q).get(...args) || null; }, async all() { return { results: sql.prepare(q).all(...args) }; }, async run() { const r = sql.prepare(q).run(...args); return { meta: { changes: Number(r.changes) } }; } }; };
const DB = { prepare: stmt, async batch(list) { sql.exec('BEGIN'); try { const out = []; for (const s of list) out.push(await s.run()); sql.exec('COMMIT'); return out; } catch (e) { sql.exec('ROLLBACK'); throw e; } } };
const env = { DB, ADMIN_PASSWORD: 'test' };
const call = (path, method = 'GET', data, token) => worker.fetch(new Request('https://api.test' + path, { method, headers: { Origin: 'https://everestpokerroom.com', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, ...(data ? { body: JSON.stringify(data) } : {}) }), env);

// Matching rules
const seated = seatedPlayers([{ id: 1, seats: [{ status: 'seated', memberId: 'Alex (000065)' }, { status: 'rest', memberId: 'EV-000222' }, { status: 'idle', memberId: 'Gone' }, { status: 'seated', memberId: 'Bo' }] }]);
const st = { queue: [
  { num: 1, name: 'alex', game: '50 / 100 NLH' },            // same name, no number → off
  { num: 2, name: 'Kim (000222)', game: '50 / 100 NLH' },    // number matches a resting seat → off
  { num: 3, name: 'Alex (000099)', game: '50 / 100 NLH' },   // a different Alex (other number) → stays
  { num: 4, name: 'Gone', game: '50 / 100 NLH' },            // idle seat → stays
  { num: 5, name: 'Bobby', game: '50 / 100 NLH' },           // not the same name → stays
  { num: 6, name: 'Zed', member_no: 'EV-000065', game: '25 / 50 NLH' }, // member_no matches → off
], calls: { '100 / 200 NLH': { num: 1, name: 'BO', game: '100 / 200 NLH' } } };
assert.deepEqual(dropSeated(st, seated).sort(), ['BO', 'Kim (000222)', 'Zed', 'alex']);
assert.deepEqual(st.queue.map((p) => p.num), [3, 4, 5]);
assert.deepEqual(st.calls, {});

const { token } = await (await call('/login', 'POST', { username: 'admin01', password: 'test' })).json();
const tables = (who) => Array.from({ length: 4 }, (_, i) => ({ id: i + 1, isRunning: i === 0, blinds: '50 / 100', gameType: 'NLH', seats: Array.from({ length: 9 }, (_, j) => ({ id: j + 1, status: i === 0 && j < who.length ? 'seated' : 'idle', memberId: i === 0 && j < who.length ? who[j] : '' })), sessions: [] }));

// Staff add a player who is already sitting → not added, named in the reply.
assert.equal((await call('/ppm', 'PUT', { version: 0, tables: tables(['Mia (000111)']) }, token)).status, 200);
let room = await (await call('/state')).json();
const s1 = structuredClone(room.state);
s1.queue.push({ num: 1, name: 'Mia (000111)', game: '50 / 100 NLH' }, { num: 2, name: 'Noah', game: '50 / 100 NLH' }); s1.counters['50 / 100 NLH'] = 3;
const put = await (await call('/state', 'PUT', { version: room.version, state: s1 }, token)).json();
assert.deepEqual(put.removed, ['Mia (000111)']);
room = await (await call('/state')).json();
assert.deepEqual(room.state.queue.map((p) => p.name), ['Noah']);

// Noah is called, then sits down on the PPM (any device): off the list and the call is cleared on the server.
const s2 = structuredClone(room.state); s2.calls['50 / 100 NLH'] = s2.queue.shift();
assert.equal((await call('/state', 'PUT', { version: room.version, state: s2 }, token)).status, 200);
room = await (await call('/state')).json();
assert.equal(room.state.calls['50 / 100 NLH'].name, 'Noah');
assert.equal((await call('/ppm', 'PUT', { version: 1, tables: tables(['Mia (000111)', 'Noah']) }, token)).status, 200);
room = await (await call('/state')).json();
assert.deepEqual(room.state.calls, {}); assert.equal(room.state.queue.length, 0);
assert.ok(sql.prepare("SELECT 1 FROM audit_log WHERE action='wait.seated'").get());

// Posters: managers add; the public list shows only live ones; the image is served.
const png = 'data:image/png;base64,' + Buffer.from('fakepng').toString('base64');
assert.equal((await call('/posters/new', 'POST', { title: 'X' }, token)).status, 400); // no picture
const add = await (await call('/posters/new', 'POST', { title: 'Fun Friday 60K', data: png }, token)).json();
await call('/posters/new', 'POST', { title: 'Old', data: png, ends: '2020-01-01' }, token);
await call('/posters/new', 'POST', { title: 'Off', data: png, active: false }, token);
let pub = await (await call('/posters')).json();
assert.deepEqual(pub.posters.map((p) => p.title), ['Fun Friday 60K']);
const img = await call(`/posters/${add.id}.jpg`);
assert.equal(img.headers.get('Content-Type'), 'image/png'); assert.equal(Buffer.from(await img.arrayBuffer()).toString(), 'fakepng');
assert.equal((await call('/posters/all', 'GET', null, token)).status, 200);
assert.equal((await call(`/posters/${add.id}`, 'POST', { title: 'Fun Friday 60K', active: false }, token)).status, 200);
pub = await (await call('/posters')).json(); assert.equal(pub.posters.length, 0);
assert.equal((await call(`/posters/${add.id}/delete`, 'POST', {}, token)).status, 200);
assert.equal((await call(`/posters/${add.id}.jpg`)).status, 404);
assert.equal((await call('/posters/all')).status, 401);
// Table change: seated at T1, waiting for T2 → stays; seated at T2 (the table he waited for) → off.
{ const st2 = { queue: [{ num: 1, name: 'Leo (000300)', game: '50 / 100 NLH', table: 'T2' }, { num: 2, name: 'Ann (000301)', game: '50 / 100 NLH', table: 'T1' }], calls: {} };
  const sp = seatedPlayers([{ id: 1, seats: [{ status: 'seated', memberId: 'Leo (000300)' }, { status: 'seated', memberId: 'Ann (000301)' }] }]);
  assert.deepEqual(dropSeated(st2, sp), ['Ann (000301)']); assert.deepEqual(st2.queue.map((p) => p.name), ['Leo (000300)']);
  assert.deepEqual(dropSeated(st2, seatedPlayers([{ id: 2, seats: [{ status: 'seated', memberId: 'Leo (000300)' }] }])), ['Leo (000300)']); }
// Lineup wording: in house vs reserved on the way.
assert.equal(fullLine(0, 1), '(TABLE FULL – 1 RESERVED ON THE WAY )');
assert.equal(fullLine(1, 2), '(TABLE FULL – 1 ON THE WAITING LIST · 2 RESERVED ON THE WAY )');
assert.equal(fullLine(0, 0), '(TABLE FULL – JOIN THE WAITING LIST )');
console.log('PASS waiting list: on the way wording; seated players never on the list (staff add refused, PPM seat clears list + call); posters add / live window / off / delete / public image');
