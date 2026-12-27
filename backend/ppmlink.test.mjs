import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import worker from './worker.mjs';
import { staffSql } from './create-staff.mjs';

const sql = new DatabaseSync(':memory:');
sql.exec(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'));
const stmt = (q) => { let a = []; return { bind(...v) { a = v; return this; }, async first() { return sql.prepare(q).get(...a) || null; }, async all() { return { results: sql.prepare(q).all(...a) }; }, async run() { const r = sql.prepare(q).run(...a); return { meta: { changes: Number(r.changes) } }; } }; };
const DB = { prepare: stmt, async batch(l) { sql.exec('BEGIN'); try { const o = []; for (const s of l) o.push(await s.run()); sql.exec('COMMIT'); return o; } catch (e) { sql.exec('ROLLBACK'); throw e; } } };
const env = { DB, ADMIN_PASSWORD: 'x', MASTER_USERS: 'Boss' };
const call = async (path, method = 'GET', data, token) => {
  const res = await worker.fetch(new Request('https://api.test' + path, { method, headers: { Origin: 'https://everestpokerroom.com', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, ...(data ? { body: JSON.stringify(data) } : {}) }), env);
  return { status: res.status, body: await res.json() };
};
sql.exec(await staffSql(['Boss:boss-pass', 'Mary:mary-pass:staff']));
const mary = (await call('/login', 'POST', { username: 'Mary', password: 'mary-pass' })).body.token;
const mk = async (nick) => (await call('/members', 'POST', { nickname: nick, nationality: 'Philippines', confirm_duplicate: true }, mary)).body.member_no;
const A = await mk('Rolan'), B = await mk('Erwin'), C = await mk('Cho');

// PPM: T1 running, Rolan already seated at seat 7 (typed by nickname, as staff do today).
const seat = (id, extra = {}) => ({ id, memberId: '', status: 'idle', activeSeconds: 0, restSeconds: 0, lastActiveStart: null, lastRestStart: null, buyInAmount: 0, transferNote: null, sessionStart: null, selectedForBatch: false, ...extra });
const t0 = Date.now() - 3600e3;
const tables = Array.from({ length: 4 }, (_, i) => ({ id: i + 1, name: ['T1', 'T2', 'T3', 'T5'][i], gameType: 'NLH', blinds: '50 / 100', openedAt: null, closedAt: null, elapsedSeconds: 0, lastStartTime: null, isRunning: i === 0,
  seats: Array.from({ length: 9 }, (_, j) => j === 6 && i === 0 ? seat(7, { memberId: 'Rolan', status: 'seated', lastActiveStart: t0, sessionStart: '2026-11-21 20:00:00', buyInAmount: 10000 }) : seat(j + 1)), sessions: [] }));
assert.equal((await call('/ppm', 'PUT', { version: 0, tables }, mary)).status, 200);

assert.equal((await call('/ppm/waiting')).status, 401, 'sign-in required');
// Add-on: the seated player's buy-in goes up.
let r = await call('/ppm/cage-event', 'POST', { key: 'e1', kind: 'buyin', member_no: A, amount: 5000 }, mary);
assert.equal(r.status, 200); assert.equal(r.body.result.action, 'addon');
let ppm = (await call('/ppm', 'GET', null, mary)).body;
assert.equal(ppm.tables[0].seats[6].buyInAmount, 15000); assert.equal(ppm.version, 2);
// Same event again (retry): not applied twice.
r = await call('/ppm/cage-event', 'POST', { key: 'e1', kind: 'buyin', member_no: A, amount: 5000 }, mary);
assert.equal(r.body.repeated, true);
assert.equal((await call('/ppm', 'GET', null, mary)).body.tables[0].seats[6].buyInAmount, 15000);
// The same event sent twice at the same moment (a resend while the first is still running): applied once.
await Promise.all([1, 2, 3].map(() => call('/ppm/cage-event', 'POST', { key: 'e1x', kind: 'buyin', member_no: A, amount: 1000 }, mary)));
assert.equal((await call('/ppm', 'GET', null, mary)).body.tables[0].seats[6].buyInAmount, 16000, 'concurrent copies applied once');
await call('/ppm/cage-event', 'POST', { key: 'e1y', kind: 'adjust', member_no: A, amount: -1000 }, mary);
assert.equal((await call('/ppm', 'GET', null, mary)).body.tables[0].seats[6].buyInAmount, 15000);
// Cash Out Request (clock stopped), then an add-on: the request is cancelled and the clock runs again.
{ // A Cash Out Request left on an empty seat is dropped on save.
  const cur = (await call('/ppm', 'GET', null, mary)).body; cur.tables[0].seats[8].cashoutAsked = { at: 1, by: 'x' }; assert.equal(cur.tables[0].seats[8].status, 'idle');
  assert.equal((await call('/ppm', 'PUT', { version: cur.version, tables: cur.tables }, mary)).status, 200);
  assert.equal((await call('/ppm', 'GET', null, mary)).body.tables[0].seats[8].cashoutAsked, null); }
{ const cur = (await call('/ppm', 'GET', null, mary)).body; const st = cur.tables[0].seats[6];
  Object.assign(st, { status: 'rest', lastActiveStart: null, lastRestStart: Date.now() - 60000, activeSeconds: 3600, cashoutAsked: { at: Date.now(), by: 'Phoebe' } });
  assert.equal((await call('/ppm', 'PUT', { version: cur.version, tables: cur.tables }, mary)).status, 200);
  r = await call('/ppm/cage-event', 'POST', { key: 'e1b', kind: 'buyin', member_no: A, amount: 1000 }, mary); assert.equal(r.body.result.action, 'addon');
  const s2 = (await call('/ppm', 'GET', null, mary)).body.tables[0].seats[6];
  assert.equal(s2.status, 'seated'); assert.equal(s2.cashoutAsked, null); assert.ok(s2.lastActiveStart); assert.ok(s2.restSeconds >= 59); assert.equal(s2.buyInAmount, 16000); }
// A cage correction: adjust the seated player's buy-in by a signed amount; never below 0; the seat stays.
r = await call('/ppm/cage-event', 'POST', { key: 'adj1', kind: 'adjust', member_no: A, amount: -6000 }, mary);
assert.equal(r.body.result.action, 'adjusted');
assert.equal((await call('/ppm', 'GET', null, mary)).body.tables[0].seats[6].buyInAmount, 10000);
r = await call('/ppm/cage-event', 'POST', { key: 'adj2', kind: 'buyin', member_no: A, amount: -1 }, mary); assert.equal(r.status, 400, 'negative only for adjust');
await call('/ppm/cage-event', 'POST', { key: 'adj3', kind: 'adjust', member_no: A, amount: 6000 }, mary);
assert.equal((await call('/ppm', 'GET', null, mary)).body.tables[0].seats[6].buyInAmount, 16000);
// New player: waiting for a seat; a second buy-in before seating adds up.
// On the waiting list as "On the way": the buy-in makes him waiting in house; others stay as they are.
{ const st = JSON.parse(sql.prepare('SELECT data FROM room WHERE id=1').get().data); st.queue = [{ num: 1, name: `B (${B.slice(-6)})`, member_no: B.slice(-6), game: '50 / 100 NLH', onWay: true }, { num: 2, name: 'Other', game: '50 / 100 NLH', onWay: true }];
  sql.prepare('UPDATE room SET data=? WHERE id=1').run(JSON.stringify(st)); }
r = await call('/ppm/cage-event', 'POST', { key: 'e2', kind: 'buyin', member_no: B, amount: 5000 }, mary);
{ const st = JSON.parse(sql.prepare('SELECT data FROM room WHERE id=1').get().data); assert.equal(st.queue[0].onWay, undefined, 'in house after the buy-in'); assert.equal(st.queue[1].onWay, true);
  assert.ok(sql.prepare("SELECT 1 FROM audit_log WHERE action='wait.arrived'").get()); st.queue = []; sql.prepare('UPDATE room SET data=? WHERE id=1').run(JSON.stringify(st)); }
assert.equal(r.body.result.action, 'waiting');
await call('/ppm/cage-event', 'POST', { key: 'e3', kind: 'buyin', member_no: B, amount: 2000 }, mary);
let w = (await call('/ppm/waiting', 'GET', null, mary)).body.waiting;
assert.equal(w.length, 1); assert.equal(w[0].amount, 7000); assert.equal(w[0].member_no, B);
// Seat: taken seat / closed table refused, free seat works.
assert.equal((await call('/ppm/seat', 'POST', { id: w[0].id, table_id: 1, seat_id: 7 }, mary)).status, 409, 'seat taken');
assert.equal((await call('/ppm/seat', 'POST', { id: w[0].id, table_id: 2, seat_id: 1 }, mary)).status, 409, 'table not running');
r = await call('/ppm/seat', 'POST', { id: w[0].id, table_id: 1, seat_id: 4 }, mary);
assert.equal(r.status, 200); const s4 = r.body.tables[0].seats[3];
assert.equal(s4.status, 'seated'); assert.equal(s4.memberId, B); assert.equal(s4.buyInAmount, 7000); assert.ok(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(s4.sessionStart));
assert.equal((await call('/ppm/waiting', 'GET', null, mary)).body.waiting.length, 0, 'off the list once seated');
assert.equal((await call('/ppm/seat', 'POST', { id: w[0].id, table_id: 1, seat_id: 5 }, mary)).status, 409, 'cannot seat twice');
// Cash-out at the cage: the seat is left, the session is written with the cash-out, the member gets the play time.
r = await call('/ppm/cage-event', 'POST', { key: 'e4', kind: 'cashout', member_no: A, amount: 22000 }, mary);
assert.equal(r.body.result.action, 'left'); assert.equal(r.body.result.seat, 7);
ppm = (await call('/ppm', 'GET', null, mary)).body;
assert.equal(ppm.tables[0].seats[6].status, 'idle');
const sess = ppm.tables[0].sessions.find((x) => x.memberId === 'Rolan');
assert.equal(sess.cashOutAmount, 22000); assert.equal(sess.buyInAmount, 16000); assert.ok(sess.activeSeconds >= 3590);
const ps = sql.prepare("SELECT ps.buy_in, sr.cash_out, m.member_no FROM play_sessions ps JOIN members m ON m.id=ps.member_id LEFT JOIN session_results sr ON sr.session_id=ps.id").all();
assert.equal(ps.length, 1); assert.equal(ps[0].member_no, A); assert.equal(ps[0].cash_out, 22000); assert.equal(ps[0].buy_in, 16000);
const pub = (await call('/state')).body.state; assert.equal(pub.occupied[0][6], 0); assert.equal(pub.occupied[0][3], 1);
// A second cash-out after the seat was left, and a buy-in correction after Leave: the last game session changes.
r = await call('/ppm/cage-event', 'POST', { key: 'e4b', kind: 'cashout', member_no: A, amount: 1000 }, mary);
assert.equal(r.body.result.action, 'session_updated');
r = await call('/ppm/cage-event', 'POST', { key: 'e4c', kind: 'adjust', member_no: A, amount: -6000 }, mary);
assert.equal(r.body.result.action, 'session_updated');
{ const x = sql.prepare("SELECT ps.buy_in, sr.cash_out FROM play_sessions ps LEFT JOIN session_results sr ON sr.session_id=ps.id").get(); assert.equal(x.cash_out, 23000); assert.equal(x.buy_in, 10000); }
// Bought in, never seated, cashed out: off the waiting list.
await call('/ppm/cage-event', 'POST', { key: 'e5', kind: 'buyin', member_no: C, amount: 3000 }, mary);
r = await call('/ppm/cage-event', 'POST', { key: 'e6', kind: 'cashout', member_no: C, amount: 3000 }, mary);
assert.equal(r.body.result.action, 'not_seated'); assert.equal((await call('/ppm/waiting', 'GET', null, mary)).body.waiting.length, 0);
// Remove from the waiting list by hand.
await call('/ppm/cage-event', 'POST', { key: 'e7', kind: 'buyin', member_no: C, amount: 1000 }, mary);
w = (await call('/ppm/waiting', 'GET', null, mary)).body.waiting;
assert.equal((await call(`/ppm/waiting/${w[0].id}/remove`, 'POST', { reason: 'left' }, mary)).status, 200);
assert.equal((await call('/ppm/waiting', 'GET', null, mary)).body.waiting.length, 0);
// Not playing: PPM asks the cage to cash him out; he stays listed (marked) until the cage pays; cancel, a new buy-in or a seat clears it.
{ const N = await mk('NoPlay'), W = async () => (await call('/ppm/waiting', 'GET', null, mary)).body.waiting.find((x) => x.member_no === N);
  const ev = (key, kind, amount) => call('/ppm/cage-event', 'POST', { key, kind, member_no: N, amount }, mary);
  await ev('np1', 'buyin', 4000); let x = await W(); assert.equal(x.cashout_at, null);
  assert.equal((await call(`/ppm/waiting/${x.id}/cash-out`, 'POST', {}, mary)).status, 200); x = await W(); assert.ok(x.cashout_at); assert.equal(x.cashout_by, 'Mary'); assert.equal(x.amount, 4000);
  assert.ok(sql.prepare("SELECT 1 FROM audit_log WHERE action='ppm.not_playing'").get());
  await call(`/ppm/waiting/${x.id}/cash-out`, 'POST', { cancel: true }, mary); assert.equal((await W()).cashout_at, null, 'cancelled');
  await call(`/ppm/waiting/${x.id}/cash-out`, 'POST', {}, mary); await ev('np2', 'buyin', 1000); x = await W(); assert.equal(x.cashout_at, null, 'bought in again: playing'); assert.equal(x.amount, 5000);
  await call(`/ppm/waiting/${x.id}/cash-out`, 'POST', {}, mary);
  // He played earlier today: the money he never sat with does not change that game.
  const mid = sql.prepare('SELECT id FROM members WHERE member_no=?').get(N).id, t = Math.floor(Date.now() / 1000);
  sql.prepare("INSERT INTO play_sessions(session_key,member_id,member_ref,table_name,seat,start_at,end_at,active_seconds,rest_seconds,buy_in,play_date,created_at) VALUES('np',?,?,'T1',1,?,?,60,0,2000,'2026-01-01',?)").run(mid, N, t - 900, t - 600, t);
  const sid = sql.prepare("SELECT id FROM play_sessions WHERE session_key='np'").get().id; sql.prepare("INSERT INTO session_results(session_id,cash_out,busted,entered_by,updated_at) VALUES(?,0,1,'PPM',?)").run(sid, t);
  await ev('np3', 'cashout', 5000); assert.equal(await W(), undefined, 'paid: off the list');
  assert.deepEqual({ ...sql.prepare('SELECT cash_out,busted FROM session_results WHERE session_id=?').get(sid) }, { cash_out: 0, busted: 1 }, 'the earlier game is unchanged');
  // The buy-in itself was a mistake and is removed at the cage: nothing left to seat.
  await ev('np4', 'buyin', 3000); assert.ok(await W()); await ev('np5', 'adjust', -3000); assert.equal(await W(), undefined, 'removed buy-in: off the list');
  sql.prepare('DELETE FROM session_results WHERE session_id=?').run(sid); sql.prepare('DELETE FROM play_sessions WHERE id=?').run(sid); }
// A name with no member number: PPM untouched.
assert.equal((await call('/ppm/cage-event', 'POST', { key: 'e8', kind: 'buyin', member_no: 'Walk-in', amount: 1000 }, mary)).body.result.action, 'no_member');
assert.equal((await call('/ppm/cage-event', 'POST', { key: 'e9', kind: 'nope', member_no: A, amount: 1 }, mary)).status, 400);
// PPM's own saves keep working after server changes (version moved on).
ppm = (await call('/ppm', 'GET', null, mary)).body;
assert.equal((await call('/ppm', 'PUT', { version: ppm.version, tables: ppm.tables }, mary)).status, 200);
// Chips on hold (Hee stands up): seat left, waiting marked HOLD, cage gets chip_hold; seating gives the chips back (chip_release).
{
  const D = await mk('Hee'), E = await mk('Patrick');
  sql.prepare("INSERT INTO cage_docs(coll,id,data,deleted,version,rev,updated,updated_by) VALUES('players','hee',?,0,1,0,0,'t')").run(JSON.stringify({ name: 'Hee', no: D, hold: true }));
  sql.prepare("INSERT INTO cage_docs(coll,id,data,deleted,version,rev,updated,updated_by) VALUES('players','pat',?,0,1,0,0,'t')").run(JSON.stringify({ name: 'Patrick', no: E }));
  let cur = (await call('/ppm', 'GET', null, mary)).body;
  cur.tables[0].seats[1] = seat(2, { memberId: D, status: 'seated', lastActiveStart: Date.now() - 600e3, sessionStart: '2026-11-30 20:00:00', buyInAmount: 5000 });
  cur.tables[0].seats[2] = seat(3, { memberId: 'Patrick', status: 'seated', lastActiveStart: Date.now(), sessionStart: '2026-11-30 20:00:00', buyInAmount: 5000 });
  assert.equal((await call('/ppm', 'PUT', { version: cur.version, tables: cur.tables }, mary)).status, 200);
  // Anyone may hold chips now: a member with no cage player yet gets one (named tray).
  assert.equal((await call('/ppm/hold', 'POST', { table_id: 1, seat_id: 2, amount: 0 }, mary)).status, 400);
  r = await call('/ppm/hold', 'POST', { table_id: 1, seat_id: 2, amount: 7000 }, mary);
  assert.equal(r.status, 200); assert.equal(r.body.result.action, 'hold');
  assert.equal(r.body.tables[0].seats[1].status, 'idle');
  const sess = r.body.tables[0].sessions.at(-1); assert.equal(sess.cashOutAmount, 7000); assert.equal(sess.buyInAmount, 5000);
  let w = (await call('/ppm/waiting', 'GET', null, mary)).body.waiting.find((x) => x.member_no === D);
  assert.equal(w.amount, 7000); assert.equal(w.hold_amount, 7000);
  const ent = (k) => sql.prepare("SELECT id,data FROM cage_docs WHERE coll='entries' AND json_extract(data,'$.type')=?").all(k).map((x) => ({ id: x.id, ...JSON.parse(x.data) }));
  assert.equal(ent('chip_hold').length, 1); assert.equal(ent('chip_hold')[0].player, 'hee'); assert.equal(ent('chip_hold')[0].amount, 7000); assert.deepEqual(ent('chip_hold')[0].legs, []);
  assert.equal((await call(`/ppm/waiting/${w.id}/remove`, 'POST', { reason: 'left' }, mary)).status, 409, 'held chips: settle at the cage');
  await call('/ppm/cage-event', 'POST', { key: 'h-co', kind: 'cashout', member_no: D, amount: 100 }, mary);
  assert.ok((await call('/ppm/waiting', 'GET', null, mary)).body.waiting.some((x) => x.id === w.id), 'a cash-out does not drop the hold');
  const free = (await call('/ppm', 'GET', null, mary)).body.tables[0].seats.find((x) => x.status === 'idle' && x.id !== 2).id;
  r = await call('/ppm/seat', 'POST', { id: w.id, table_id: 1, seat_id: free }, mary);
  assert.equal(r.status, 200); assert.equal(r.body.tables[0].seats[free - 1].buyInAmount, 7000);
  const rel = ent('chip_release'); assert.equal(rel.length, 1); assert.equal(rel[0].id, 'rel-' + w.id); assert.equal(rel[0].amount, 7000); assert.equal(rel[0].player, 'hee');
  // From the cage: hold (the cage wrote its own entry), then settled at the cage → off the list.
  r = await call('/ppm/cage-event', 'POST', { key: 'hcage1', kind: 'hold', member_no: D, amount: 3000 }, mary);
  assert.equal(r.body.result.action, 'hold'); assert.equal(ent('chip_hold').length, 1, 'cage path writes no second entry');
  assert.equal((await call('/ppm', 'GET', null, mary)).body.tables[0].seats[free - 1].status, 'idle');
  w = (await call('/ppm/waiting', 'GET', null, mary)).body.waiting.find((x) => x.member_no === D); assert.equal(w.hold_amount, 3000);
  r = await call('/ppm/cage-event', 'POST', { key: 'hpart1', kind: 'hold_settle', member_no: D, amount: 1000 }, mary);
  assert.equal(r.body.result.action, 'hold_part_settled');
  w = (await call('/ppm/waiting', 'GET', null, mary)).body.waiting.find((x) => x.member_no === D); assert.equal(w.amount, 2000); assert.equal(w.hold_amount, 2000);
  r = await call('/ppm/cage-event', 'POST', { key: 'hadj1', kind: 'adjust', member_no: D, amount: 500 }, mary);
  w = (await call('/ppm/waiting', 'GET', null, mary)).body.waiting.find((x) => x.member_no === D); assert.equal(w.amount, 2500); assert.equal(w.hold_amount, 2500, 'a corrected hold changes the held amount too');
  r = await call('/ppm/cage-event', 'POST', { key: 'hset1', kind: 'hold_settle', member_no: D, amount: 2500 }, mary);
  assert.equal(r.body.result.action, 'hold_settled');
  assert.ok(!(await call('/ppm/waiting', 'GET', null, mary)).body.waiting.some((x) => x.member_no === D));
}
// Reset Table with a player still seated (the 12/11 case): the seat vanishes without a Leave row.
// The server saves his game anyway, and the cage cash-out later lands on it.
{
  const E = await mk('Kyle');
  let cur = (await call('/ppm', 'GET', null, mary)).body;
  const tb = structuredClone(cur.tables); const sid = tb[1].seats.findIndex((x) => x.status === 'idle');
  tb[1].isRunning = true;
  tb[1].seats[sid] = seat(sid + 1, { memberId: E, status: 'rest', activeSeconds: 1800, restSeconds: 60, lastRestStart: Date.now() - 60e3, sessionStart: '2026-12-11 19:02:52', buyInAmount: 5000 });
  assert.equal((await call('/ppm', 'PUT', { version: cur.version, tables: tb }, mary)).status, 200);
  // A name corrected on the same seat (same start) is not a lost seat.
  cur = (await call('/ppm', 'GET', null, mary)).body; const fix = structuredClone(cur.tables); fix[1].seats[sid].memberId = E.toLowerCase();
  assert.equal((await call('/ppm', 'PUT', { version: cur.version, tables: fix }, mary)).status, 200);
  assert.equal(sql.prepare("SELECT COUNT(*) n FROM play_sessions WHERE lower(member_ref)=lower(?)").get(E).n, 0, 'rename: nothing saved');
  cur = (await call('/ppm', 'GET', null, mary)).body; const wiped = structuredClone(cur.tables);
  wiped[1] = { ...wiped[1], isRunning: false, seats: wiped[1].seats.map((x) => seat(x.id)), sessions: [] };
  assert.equal((await call('/ppm', 'PUT', { version: cur.version, tables: wiped }, mary)).status, 200);
  const ps = sql.prepare("SELECT * FROM play_sessions WHERE lower(member_ref)=lower(?)").all(E);
  assert.equal(ps.length, 1, 'game saved although the seat was wiped'); assert.equal(ps[0].buy_in, 5000); assert.equal(ps[0].table_name, 'T2'); assert.ok(ps[0].member_id, 'linked to the member');
  assert.ok(ps[0].active_seconds >= 1800 && ps[0].rest_seconds >= 120, 'play and break time kept');
  assert.ok(sql.prepare("SELECT 1 FROM audit_log WHERE action='ppm.autosave'").get(), 'logged');
  r = await call('/ppm/cage-event', 'POST', { key: 'kyle-co', kind: 'cashout', member_no: E, amount: 5700 }, mary);
  assert.equal(r.body.result.action, 'session_updated', 'the cage cash-out lands on the saved game');
  assert.equal(sql.prepare('SELECT cash_out FROM session_results WHERE session_id=?').get(ps[0].id).cash_out, 5700);
  // Saving the same state again adds nothing.
  cur = (await call('/ppm', 'GET', null, mary)).body;
  assert.equal((await call('/ppm', 'PUT', { version: cur.version, tables: cur.tables }, mary)).status, 200);
  assert.equal(sql.prepare("SELECT COUNT(*) n FROM play_sessions WHERE lower(member_ref)=lower(?)").get(E).n, 1);
}
// Any member may hold chips (not only Hee / Patrick); one the cage doesn't know yet is added as a cage player.
{
  const K = await mk('Kim');
  let cur = (await call('/ppm', 'GET', null, mary)).body; const tb = structuredClone(cur.tables); const sid = tb[0].seats.findIndex((x) => x.status === 'idle');
  tb[0].seats[sid] = seat(sid + 1, { memberId: K, status: 'seated', lastActiveStart: Date.now() - 600e3, sessionStart: '2026-12-15 20:00:00', buyInAmount: 5000 });
  assert.equal((await call('/ppm', 'PUT', { version: cur.version, tables: tb }, mary)).status, 200);
  const r2 = await call('/ppm/hold', 'POST', { table_id: tb[0].id, seat_id: sid + 1, amount: 3000 }, mary);
  assert.equal(r2.status, 200, JSON.stringify(r2.body));
  const cpRow = sql.prepare("SELECT id,data FROM cage_docs WHERE coll='players' AND json_extract(data,'$.no')=?").get(K);
  assert.ok(cpRow, 'cage player created'); assert.ok(sql.prepare("SELECT 1 FROM cage_docs WHERE coll='entries' AND json_extract(data,'$.type')='chip_hold' AND json_extract(data,'$.player')=?").get(cpRow.id), 'hold recorded in the cage');
}
console.log('PASS ppm link: anyone can hold chips, reset with a player seated still saves his game (cage cash-out lands on it), add-on, waiting list, seat, cash-out leaves the seat with session + member play time, retries ignored, public room updated');
// Undo a Leave / Busted pressed by mistake (the 12/20 MR PARKK case): the player sits back, play time goes on, the history session goes.
{
  const { ppmLocal } = await import('./ppmlink.mjs');
  const P = await mk('Parkk'), Q = await mk('Quinn');
  let cur = (await call('/ppm', 'GET', null, mary)).body; let tb = structuredClone(cur.tables);
  const t = tb[0], sid = t.seats.findIndex((x) => x.status === 'idle');
  const start = ppmLocal(Date.now() - 3 * 3600e3), left = Date.now() - 5 * 60e3;
  t.sessions.push({ date: start.slice(0, 10), tableId: t.id, tableName: t.name, seatId: sid + 1, memberId: P, startTime: start, endTime: ppmLocal(left), activeSeconds: 10000, restSeconds: 100, durationHMS: '02:46:40', buyInDisplay: '40000', buyInAmount: 40000, transferNote: null, cashOutAmount: 0, busted: true });
  assert.equal((await call('/ppm', 'PUT', { version: cur.version, tables: tb }, mary)).status, 200);
  assert.equal(sql.prepare("SELECT COUNT(*) n FROM play_sessions WHERE member_ref=?").get(P).n, 1, 'busted game recorded');
  // Someone else took that seat: undo asks for another seat.
  cur = (await call('/ppm', 'GET', null, mary)).body; tb = structuredClone(cur.tables);
  tb[0].seats[sid] = seat(sid + 1, { memberId: Q, status: 'seated', lastActiveStart: Date.now(), sessionStart: ppmLocal(Date.now()), buyInAmount: 1000 });
  assert.equal((await call('/ppm', 'PUT', { version: cur.version, tables: tb }, mary)).status, 200);
  const body = { table_id: 1, member_id: P, end_time: ppmLocal(left) };
  let u = await call('/ppm/undo-leave', 'POST', body, mary);
  assert.equal(u.status, 409); assert.equal(u.body.code, 'seat_taken');
  const free = tb[0].seats.findIndex((x) => x.status === 'idle') + 1;
  u = await call('/ppm/undo-leave', 'POST', { ...body, seat_id: free }, mary);
  assert.equal(u.status, 200, JSON.stringify(u.body));
  const s = u.body.tables[0].seats[free - 1];
  assert.equal(s.memberId, P); assert.equal(s.status, 'seated'); assert.equal(s.buyInAmount, 40000); assert.equal(s.sessionStart, start); assert.equal(s.activeSeconds, 10000);
  assert.ok(Math.abs(s.lastActiveStart - left) < 1000, 'time since the Leave counts as play');
  assert.ok(!u.body.tables[0].sessions.some((x) => x.memberId === P), 'row gone');
  assert.equal(sql.prepare("SELECT COUNT(*) n FROM play_sessions WHERE member_ref=?").get(P).n, 0, 'history session deleted');
  assert.ok(sql.prepare("SELECT 1 FROM audit_log WHERE action='ppm.undo_leave'").get(), 'logged');
  // Again: gone. An old screen pushing the row back does not re-add it to history.
  assert.equal((await call('/ppm/undo-leave', 'POST', body, mary)).body.code, 'gone');
  // Too late (over 30 min) and cashed out by the cage are refused.
  cur = (await call('/ppm', 'GET', null, mary)).body; tb = structuredClone(cur.tables);
  const old = ppmLocal(Date.now() - 40 * 60e3);
  tb[0].sessions.push({ tableId: 1, tableName: 'T1', seatId: 9, memberId: 'Zed', startTime: ppmLocal(Date.now() - 2 * 3600e3), endTime: old, activeSeconds: 10, restSeconds: 0, buyInAmount: 100, transferNote: null, busted: true, cashOutAmount: 0 });
  tb[0].sessions.push({ tableId: 1, tableName: 'T1', seatId: 9, memberId: 'Yan', startTime: ppmLocal(Date.now() - 2 * 3600e3), endTime: ppmLocal(Date.now() - 60e3), activeSeconds: 10, restSeconds: 0, buyInAmount: 100, transferNote: null, cashOutAmount: 500, closedBy: 'cage' });
  assert.equal((await call('/ppm', 'PUT', { version: cur.version, tables: tb }, mary)).status, 200);
  assert.equal((await call('/ppm/undo-leave', 'POST', { table_id: 1, member_id: 'Zed', end_time: old }, mary)).body.code, 'late');
  assert.equal((await call('/ppm/undo-leave', 'POST', { table_id: 1, member_id: 'Yan', end_time: tb[0].sessions.at(-1).endTime }, mary)).body.code, 'cage');
}
console.log('PASS ppm undo leave: back in the seat (or a free one), play time continues, history session deleted, refused after 30 min or once the cage paid');
