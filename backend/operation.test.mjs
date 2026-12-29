import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import worker from './worker.mjs';
import { staffSql } from './create-staff.mjs';

const sql = new DatabaseSync(':memory:');
sql.exec(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'));
const stmt = (q) => { let a = []; return { bind(...v) { if (v.length > 100) throw new Error('D1 allows at most 100 bound parameters per query (got ' + v.length + ')'); a = v; return this; }, async first() { return sql.prepare(q).get(...a) || null; }, async all() { return { results: sql.prepare(q).all(...a) }; }, async run() { const r = sql.prepare(q).run(...a); return { meta: { changes: Number(r.changes) } }; } }; };
const DB = { prepare: stmt, async batch(l) { sql.exec('BEGIN'); try { const o = []; for (const s of l) o.push(await s.run()); sql.exec('COMMIT'); return o; } catch (e) { sql.exec('ROLLBACK'); throw e; } } };
const env = { DB, ADMIN_PASSWORD: 'x', MASTER_USERS: 'Boss' };
const call = async (path, method = 'GET', data, token) => {
  const res = await worker.fetch(new Request('https://api.test' + path, { method, headers: { Origin: 'https://everestpokerroom.com', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, ...(data ? { body: JSON.stringify(data) } : {}) }), env);
  return { status: res.status, body: await res.json() };
};
// Manila wall clock → ms
const at = (s) => Date.parse(s.replace(' ', 'T') + '+08:00');
let clock = at('2026-11-02 11:00:00');
Date.now = () => clock;

sql.exec(await staffSql(['Boss:boss-pass', 'Maria:maria-pass:staff', 'Cey:cey-pass:staff', 'GER:ger-pass:staff']));
let boss = (await call('/login', 'POST', { username: 'Boss', password: 'boss-pass' })).body.token;
const relogin = async () => { boss = (await call('/login', 'POST', { username: 'Boss', password: 'boss-pass' })).body.token; };
const maria = (await call('/login', 'POST', { username: 'Maria', password: 'maria-pass' })).body.token;
assert.equal((await call('/operation', 'GET', null, maria)).status, 200, 'staff can see the operation report');
await call('/members', 'POST', { nickname: 'Wei', member_no: '000001' }, boss);
await call('/members', 'POST', { nickname: 'Jiho', member_no: '000002' }, boss);

const idle = () => Array.from({ length: 9 }, (_, j) => ({ id: j + 1, status: 'idle', memberId: '' }));
let version = 0;
const tables = Array.from({ length: 4 }, (_, i) => ({ id: i + 1, name: ['T1', 'T2', 'T3', 'T5'][i], isRunning: false, blinds: '50 / 100', gameType: 'NLH', seats: idle(), sessions: [], elapsedSeconds: 0, lastStartTime: null, openedAt: null }));
const save = async () => { await relogin(); const r = await call('/ppm', 'PUT', { version, tables }, boss); assert.equal(r.status, 200, JSON.stringify(r.body)); version = r.body.version; };

// 11:00: before noon, nothing open → still yesterday's business day.
let op = (await call('/operation', 'GET', null, boss)).body;
assert.equal(op.day, '2026-11-01');

// 13:00 T1 opens, 14:00 T3 opens.
clock = at('2026-11-02 13:00:00'); tables[0].isRunning = true; tables[0].lastStartTime = clock; tables[0].openedAt = '2026-11-02 13:00:00'; await save();
clock = at('2026-11-02 14:00:00'); tables[2].isRunning = true; tables[2].lastStartTime = clock; tables[2].openedAt = '2026-11-02 14:00:00'; await save();
// Finished sessions: Wei 13:10–17:10 buy 20k cash 32k; walk-in "Bob" 14:00–16:00 buy 10k busted; Jiho 15:00–16:00 buy 5k no cash-out.
tables[0].sessions = [
  { seatId: 1, memberId: '000001', startTime: '2026-11-02 13:10:00', endTime: '2026-11-02 17:10:00', activeSeconds: 13000, restSeconds: 1400, buyInAmount: 20000, cashOutAmount: 32000, busted: false },
  { seatId: 2, memberId: 'Bob', startTime: '2026-11-02 14:00:00', endTime: '2026-11-02 16:00:00', activeSeconds: 7200, restSeconds: 0, buyInAmount: 10000, cashOutAmount: 0, busted: true },
  { seatId: 3, memberId: 'Jiho', startTime: '2026-11-02 15:00:00', endTime: '2026-11-02 16:00:00', activeSeconds: 3600, restSeconds: 0, buyInAmount: 5000 }
];
// Wei came back and is seated now with 15k; a new walk-in "Ann" is resting with 8k.
clock = at('2026-11-02 20:00:00');
tables[0].seats[0] = { id: 1, status: 'seated', memberId: '000001', sessionStart: '2026-11-02 18:00:00', activeSeconds: 6000, restSeconds: 0, lastActiveStart: clock, buyInAmount: 15000 };
tables[0].seats[1] = { id: 2, status: 'rest', memberId: 'Ann', sessionStart: '2026-11-02 19:00:00', activeSeconds: 1800, restSeconds: 600, lastActiveStart: null, lastRestStart: clock, buyInAmount: 8000 };
await save();
// 22:00 T3 closes.
clock = at('2026-11-02 22:00:00'); tables[2].isRunning = false; tables[2].lastStartTime = null; tables[2].closedAt = '2026-11-02 22:00:00'; await save();

// 01:00 next calendar day: still business day 2026-11-02.
clock = at('2026-11-03 01:00:00'); await relogin();
op = (await call('/operation', 'GET', null, boss)).body;
assert.equal(op.day, '2026-11-02'); assert.equal(op.is_today, true);
assert.equal(op.start, at('2026-11-02 12:00:00') / 1000, 'opens at noon');
assert.equal(op.open_tables, 1);
const t1 = op.tables.find((t) => t.name === 'T1');
assert.equal(t1.seated, 1); assert.equal(t1.resting, 1); assert.equal(t1.buy_in_on_table, 23000);
assert.deepEqual(t1.players.map((p) => [p.seat, p.ref, p.status, p.buy_in, p.member && p.member.member_no]), [[1, '000001', 'seated', 15000, 'EV-000001'], [2, 'Ann', 'rest', 8000, null]]);
assert.equal(t1.players[0].member.nickname, 'Wei'); assert.ok(t1.players[0].active_seconds >= 6000);
assert.equal(op.operating.since, at('2026-11-02 13:00:00') / 1000);
assert.equal(op.operating.seconds, 12 * 3600, '13:00 → 01:00');
assert.equal(op.operating.table_seconds, 12 * 3600 + 8 * 3600, 'T1 12 h + T3 8 h');
assert.equal(op.visitors.total, 4, 'Wei, Bob, Jiho finished + Ann at the table (Wei counted once)');
assert.equal(op.visitors.at_table_now, 2);
assert.equal(op.money.buy_in_finished, 35000); assert.equal(op.money.buy_in_live, 23000); assert.equal(op.money.buy_in_total, 58000);
assert.equal(op.money.cash_out, 32000); assert.equal(op.money.missing_cash_out, 1); assert.equal(op.money.busted, 1);
assert.equal(op.play.finished_seconds, 23800);
const vl = op.visitor_list;
assert.deepEqual(vl.map((v) => v.member_no || v.ref), ['EV-000001', 'Ann', 'Bob', 'EV-000002'], 'playing now first, then by play time');
assert.equal(vl[0].buy_in, 35000); assert.equal(vl[0].cash_out, 32000); assert.equal(vl[0].win_loss, 12000); assert.ok(vl[0].play_seconds >= 19000); assert.equal(vl[0].playing_now.table, 'T1');
const bob = vl.find((v) => v.ref === 'Bob'); assert.equal(bob.busted, 1); assert.equal(bob.win_loss, -10000);
assert.equal(vl.find((v) => v.member_no === 'EV-000002').missing_cash_out, 1);
assert.equal(vl[0].sessions, 2, 'Wei left and came back: two sessions'); assert.deepEqual(vl[0].segments.map((x) => [x.table, x.seat, !!x.live]), [['T1', 1, false], ['T1', 1, true]]);

// With cage records for the day, buy-in / cash-out / W/L come from the cage (same as the cage close report).
{
  const doc = (coll, id, data) => sql.prepare("INSERT INTO cage_docs(coll,id,data,deleted,version,rev,updated,updated_by) VALUES(?,?,?,0,1,1,0,'t')").run(coll, id, JSON.stringify(data));
  doc('players', 'pw', { name: 'Wei', no: '000001' }); doc('players', 'pb', { name: 'Bob' }); doc('players', 'pz', { name: 'Zed' });
  const ent = (id, type, player, amount, method, time, extra = {}) => doc('entries', id, { date: '2026-11-02', time, createdAt: new Date(at('2026-11-02 ' + time + ':00')).toISOString(), type, player, amount, method, medium: method === 'account' ? 'chips' : 'cash', voided: false, ...extra });
  ent('c1', 'buyin', 'pw', 20000, 'cash', '13:05'); ent('c2', 'buyin', 'pw', 15000, 'account', '17:55'); ent('c3', 'cashout', 'pw', 30000, 'cash', '17:10');
  ent('c4', 'buyin', 'pb', 10000, 'cash', '13:58'); ent('c5', 'buyin', 'pz', 7000, 'cash', '21:00'); ent('c6', 'cashout', 'pz', 9000, 'cash', '23:00');
  ent('c7', 'buyin', 'pz', 99999, 'cash', '21:30', { voided: true }); ent('c8', 'buyin', 'pz', 5000, 'cash', '21:40'); sql.prepare("UPDATE cage_docs SET deleted=1 WHERE id='c8'").run();
  const oc = (await call('/operation', 'GET', null, boss)).body;
  assert.equal(oc.money.source, 'cage'); assert.equal(oc.money.buy_in_total, 52000); assert.equal(oc.money.buy_credit, 15000); assert.equal(oc.money.buy_cash, 37000);
  assert.equal(oc.money.cash_out, 39000); assert.equal(oc.money.not_in_ppm, 1); assert.equal(oc.money.ppm.buy_in_total, 58000, 'PPM numbers kept for reference');
  const w = oc.visitor_list.find((v) => v.member_no === 'EV-000001'); assert.equal(w.buy_in, 35000); assert.equal(w.cash_out, 30000); assert.equal(w.win_loss, null, 'still playing: no W/L yet'); assert.equal(w.ppm_buy_in, 35000);
  // Members list: W/L of the last visit. Only when asked for; never while the player is still in the game.
  const wlOf = async (no) => (await call('/members?wl=1&q=' + no, 'GET', null, boss)).body.members[0].last_win_loss;
  assert.equal('last_win_loss' in (await call('/members?q=EV-000001', 'GET', null, boss)).body.members[0], false);
  assert.equal(await wlOf('EV-000001'), null, 'still playing'); assert.equal(await wlOf('EV-000002'), null, 'no cash-out known');
  { const seat = sql.prepare('SELECT data FROM ppm WHERE id=1').get().data, d = JSON.parse(seat); d[0].seats[0] = { id: 1, status: 'idle', memberId: '' };
    sql.prepare('UPDATE ppm SET data=? WHERE id=1').run(JSON.stringify(d));
    assert.equal(await wlOf('EV-000001'), -5000, 'left: cage cash-out 30,000 − cage buy-ins 35,000, both games of the day');
    sql.prepare("UPDATE cage_docs SET deleted=1 WHERE id IN ('c1','c2')").run();
    assert.equal(await wlOf('EV-000001'), 12000, 'no buy-in at the cage that day: PPM 32,000 − 20,000');
    sql.prepare("UPDATE cage_docs SET deleted=0 WHERE id IN ('c1','c2')").run(); sql.prepare('UPDATE ppm SET data=? WHERE id=1').run(seat); }
  const b = oc.visitor_list.find((v) => v.ref === 'Bob'); assert.equal(b.buy_in, 10000); assert.equal(b.busted, 1); assert.equal(b.win_loss, -10000);
  const z = oc.visitor_list.find((v) => v.name === 'Zed'); assert.equal(z.no_ppm, true, 'bought in at the cage, never seated in PPM'); assert.equal(z.win_loss, 2000); assert.equal(z.sessions, 0);
  assert.equal(oc.visitor_list.find((v) => v.member_no === 'EV-000002').no_cage, true, 'PPM buy-in with no cage entry is flagged');
  assert.equal(oc.visitors.total, 5, 'Zed counts as a visitor');
  const rc = (await call('/report?from=2026-11-02&to=2026-11-02', 'GET', null, boss)).body.days[0];
  assert.equal(rc.buy_in, 52000); assert.equal(rc.cash_out, 39000); assert.equal(rc.money_source, 'cage'); assert.equal(rc.ppm_buy_in, 58000);
  // Chips on hold, or bought in again and waiting for a seat: not busted, no W/L yet.
  const jiho = async () => (await call('/operation', 'GET', null, boss)).body.visitor_list.find((v) => v.member_no === 'EV-000002');
  doc('players', 'pj', { name: 'Jiho', no: '000002' }); ent('c9', 'buyin', 'pj', 5000, 'cash', '14:58');
  let j = await jiho(); assert.equal(j.busted, 1, 'left, nothing on hold, no cash-out'); assert.equal(j.win_loss, -5000);
  const jid = sql.prepare("SELECT id FROM members WHERE member_no='EV-000002'").get().id, held = at('2026-11-02 16:00:00') / 1000;
  sql.prepare("INSERT INTO ppm_waiting(id,member_id,member_no,name,amount,status,created_at,created_by) VALUES(900,?,'EV-000002','Jiho',6050,'waiting',?,'t')").run(jid, held);
  j = await jiho(); assert.equal(j.busted, 0, 'bought in again, waiting for a seat'); assert.equal(j.win_loss, null); assert.equal(j.waiting_seat, true); assert.equal(j.on_hold, 0);
  sql.prepare("INSERT INTO ppm_holds(waiting_id,member_id,member_no,cage_player,amount,hold_entry,created_at,created_by) VALUES(900,?,'EV-000002','pj',6050,'h',?,'t')").run(jid, held);
  assert.equal(await wlOf('EV-000002'), null, 'chips on hold: no W/L yet');
  j = await jiho(); assert.equal(j.busted, 0, 'chips on hold'); assert.equal(j.win_loss, null); assert.equal(j.with_cash_out, 0); assert.equal(j.on_hold, 6050);
  // Hold released (sat back the next day): the day it was held still is not a bust, because he left with chips.
  sql.prepare("UPDATE ppm_waiting SET status='seated' WHERE id=900").run(); sql.prepare("UPDATE ppm_holds SET release_entry='r' WHERE waiting_id=900").run();
  const js = sql.prepare("SELECT id FROM play_sessions WHERE member_id=? ORDER BY start_at DESC LIMIT 1").get(jid).id;
  sql.prepare("INSERT INTO session_results(session_id,cash_out,busted,entered_by,updated_at) VALUES(?,6050,0,'cage',0)").run(js);
  j = await jiho(); assert.equal(j.busted, 0); assert.equal(j.on_hold, undefined);
  assert.equal(await wlOf('EV-000002'), 1050, 'left with 6,050 chips, not cashed out that day: not a 5,000 loss');
  // Bought in at the cage but not at a table yet: not busted, no W/L.
  doc('players', 'pd', { name: 'Da Pao' }); ent('c10', 'buyin', 'pd', 20000, 'cash', '21:50');
  let dp = await call('/operation', 'GET', null, boss); const bustedBefore = dp.body.money.busted; dp = dp.body.visitor_list.find((v) => v.name === 'Da Pao');
  assert.equal(dp.not_seated, true); assert.equal(dp.no_ppm, true); assert.equal(dp.busted, 0); assert.equal(dp.win_loss, null); assert.equal(dp.with_cash_out, 0); assert.equal(dp.buy_in, 20000);
  // He goes home and gets the same money back: did not play, nothing missing in PPM, W/L 0.
  ent('c11', 'cashout', 'pd', 20000, 'cash', '21:59'); { const o = (await call('/operation', 'GET', null, boss)).body, x = o.visitor_list.find((v) => v.name === 'Da Pao');
    assert.equal(x.not_played, true); assert.equal(x.not_seated, undefined); assert.equal(x.win_loss, 0); assert.equal(x.busted, 0); assert.equal(o.money.not_in_ppm, o.visitor_list.filter((v) => v.no_ppm && v !== x).length); }
  sql.prepare("DELETE FROM cage_docs WHERE coll='entries' AND id='c11'").run();
  // The same day looked at later: the cage W/L stays (as in the close report), still never "busted".
  { const c0 = clock, openRuns = sql.prepare('SELECT run_key FROM table_runs WHERE closed_at IS NULL').all().map((r) => r.run_key);
    sql.prepare('UPDATE table_runs SET closed_at=? WHERE closed_at IS NULL').run(at('2026-11-03 03:00:00') / 1000); clock = at('2026-11-04 14:00:00'); await relogin();
    dp = (await call('/operation?day=2026-11-02', 'GET', null, boss)).body; assert.equal(dp.is_today, false); dp = dp.visitor_list.find((v) => v.name === 'Da Pao');
    assert.equal(dp.not_seated, undefined); assert.equal(dp.busted, 0); assert.equal(dp.win_loss, -20000);
    for (const k of openRuns) sql.prepare('UPDATE table_runs SET closed_at=NULL WHERE run_key=?').run(k);
    clock = c0; await relogin(); }
  assert.equal((await call('/operation', 'GET', null, boss)).body.money.busted, bustedBefore);
  // Busted, then bought in again and playing: the first game is not shown as busted (also with one table selected).
  sql.prepare("INSERT INTO session_results(session_id,cash_out,busted,entered_by,updated_at) SELECT ps.id,0,1,'t',0 FROM play_sessions ps JOIN members m ON m.id=ps.member_id WHERE m.member_no='EV-000001' ON CONFLICT(session_id) DO UPDATE SET cash_out=0,busted=1").run();
  const again = (await call('/operation', 'GET', null, boss)).body.visitor_list.find((v) => v.member_no === 'EV-000001');
  assert.equal(again.busted, 0); assert.ok(again.segments.every((g) => !g.busted));
  sql.prepare("UPDATE session_results SET cash_out=32000,busted=0 WHERE session_id IN (SELECT ps.id FROM play_sessions ps JOIN members m ON m.id=ps.member_id WHERE m.member_no='EV-000001')").run();
  sql.prepare('DELETE FROM session_results WHERE session_id=?').run(js); sql.prepare('DELETE FROM ppm_holds').run(); sql.prepare('DELETE FROM ppm_waiting').run();
  sql.prepare("DELETE FROM cage_docs").run();
}

// Cross-night: T1 is still running at 07:00, so it is still business day 2026-11-02, even if someone sits down now.
clock = at('2026-11-03 07:00:00'); await relogin();
tables[0].sessions.push({ seatId: 3, memberId: 'Late', startTime: '2026-11-03 06:40:00', endTime: '2026-11-03 06:55:00', activeSeconds: 900, restSeconds: 0, buyInAmount: 1000 }); await save();
assert.equal((await call('/operation', 'GET', null, boss)).body.day, '2026-11-02', 'night game carries the day past 06:00');
// The night game ends at 08:00; a fresh table at 10:30 starts the new business day.
clock = at('2026-11-03 08:00:00'); tables[0].isRunning = false; tables[0].lastStartTime = null; await save();
clock = at('2026-11-03 10:30:00'); tables[1].isRunning = true; tables[1].lastStartTime = clock; tables[1].openedAt = '2026-11-03 10:30:00'; await save();
op = (await call('/operation', 'GET', null, boss)).body;
assert.equal(op.day, '2026-11-03', 'table opened at 10:30 starts the new business day');
assert.equal(op.start, at('2026-11-03 10:30:00') / 1000);
const prev = (await call('/operation?day=2026-11-02', 'GET', null, boss)).body;
assert.equal(prev.end, at('2026-11-03 10:30:00') / 1000, 'previous day ends when the next one opens');
assert.equal(prev.tables.length, 0, 'no live tables on a past day');
assert.equal(prev.money.buy_in_finished, 36000, 'the 06:40 sit-down belongs to the night');
assert.deepEqual(op.history, []);


// Operation Report: managers enter revenue and BBJ per day; the rest comes from PPM.
await relogin(); const maria2 = (await call('/login', 'POST', { username: 'Maria', password: 'maria-pass' })).body.token;
assert.equal((await call('/report', 'GET', null, maria2)).status, 200, 'report: staff can see it');
assert.equal((await call('/report/day/2026-10-31', 'PUT', { bbj_main: '1' }, maria2)).status, 403, 'report: only managers change figures');
assert.equal((await call('/report/day/2026-10-31', 'PUT', { bbj_main: '270,000.00', bbj_reserve: '74,000' }, boss)).status, 200);
assert.equal((await call('/report/day/2026-11-02', 'PUT', { tables: { T1: '50,000', T3: 35000 }, bbj_main: '273,962.25', bbj_reserve: 74555.25 }, boss)).status, 200);
assert.equal((await call('/report/day/2026-11-01', 'PUT', { bbj_main: 1000, bbj_reserve: 74100, bbj_paid: 271000 }, boss)).status, 200);
assert.equal((await call('/report/day/2026-11-02', 'PUT', { revenue: -5 }, boss)).status, 400);
assert.equal((await call('/report/day/2026-12-31', 'PUT', { revenue: 5 }, boss)).status, 400, 'no future days');
let rep = (await call('/report?from=2026-11-01&to=2026-11-03', 'GET', null, boss)).body;
assert.deepEqual(rep.days.map((d) => d.day), ['2026-11-01', '2026-11-02', '2026-11-03']);
const r2 = rep.days[1];
assert.equal(r2.revenue, 85000); assert.deepEqual(r2.table_revenue, { T1: 50000, T3: 35000 }); assert.equal(r2.bbj_main, 273962.25); assert.equal(r2.bbj_reserve, 74555.25); assert.equal(r2.updated_by, 'Boss');
assert.equal(r2.table_seconds, 19 * 3600 + 8 * 3600, 'T1 13:00 → 08:00 when the night game ended, T3 8 h');
assert.deepEqual(r2.tables, ['T1', 'T3']);
// Players still seated (000001 and Ann since 11-02) count too: +1 visitor (Ann), +2 sessions, their buy-ins so far, no cash-out yet.
assert.equal(r2.visitors, 5); assert.equal(r2.members, 2); assert.equal(r2.sessions, 6); assert.equal(r2.buy_in, 36000 + 15000 + 8000); assert.equal(r2.cash_out, 32000); assert.equal(r2.playing_now, 2);
assert.equal(r2.levels['50 / 100 NLH'].table_seconds, r2.table_seconds);
assert.equal(rep.totals.revenue, 85000); assert.equal(rep.totals.entered_days, 1);
{ const t3 = rep.totals.tables.T3; assert.equal(t3.revenue, 35000); assert.equal(t3.table_seconds, 8 * 3600); assert.equal(t3.days, 1); assert.equal(t3.bb_hours, 800, '8 h × BB 100'); }
// Only days with that table's revenue entered count toward revenue per hour.
{ const t1 = rep.totals.tables.T1; assert.equal(t1.revenue_days, 1); assert.equal(t1.revenue_seconds, rep.days[1].table_seconds_by.T1); assert.ok(t1.table_seconds >= t1.revenue_seconds); }
assert.equal(rep.totals.revenue_table_seconds, rep.days[1].table_seconds, 'only 11-02 has revenue');
// Clearing one table keeps the other; the BBJ board is untouched.
assert.equal((await call('/report/day/2026-11-02', 'PUT', { tables: { T3: '' } }, boss)).status, 200);
let chk = (await call('/report?from=2026-11-02&to=2026-11-02', 'GET', null, boss)).body.days[0];
assert.equal(chk.revenue, 50000); assert.equal(chk.bbj_main, 273962.25);
await call('/report/day/2026-11-02', 'PUT', { tables: { T3: 35000 } }, boss);
// 10-31 board 344,000 → 11-01 board 75,100 after paying 271,000 (growth 2,100) → 11-02 board 348,517.50 (growth 273,417.50).
assert.equal(rep.days[0].bbj_growth, 2100); assert.equal(rep.days[1].bbj_growth, 273417.5);
assert.deepEqual(rep.bbj, { as_of: '2026-11-02', main: 273962.25, reserve: 74555.25, before: 344000, paid: 271000, growth: 275517.5 });
const op2 = (await call('/operation?day=2026-11-02', 'GET', null, boss)).body;
assert.deepEqual(op2.bbj, { day: '2026-11-02', main: 273962.25, reserve: 74555.25 }, 'Live Operation shows the latest board');
// A level change while the table runs splits the table hours.
clock = at('2026-11-03 11:30:00'); tables[1].blinds = '100 / 200'; await save();
clock = at('2026-11-03 12:30:00');
rep = (await call('/report?from=2026-11-03&to=2026-11-03', 'GET', null, boss)).body;
assert.equal(rep.days[0].levels['50 / 100 NLH'].table_seconds, 3600, 'T2 10:30–11:30 (T1 closed at 08:00)');
assert.equal(rep.days[0].levels['100 / 200 NLH'].table_seconds, 3600, 'T2 11:30–12:30');

// Master fixes: list runs, change times, delete a table opened by mistake.
assert.equal((await call('/operation/runs?day=2026-11-02', 'GET', null, maria2)).status, 403);
let runs = (await call('/operation/runs?day=2026-11-02', 'GET', null, boss)).body.runs;
const t3run = runs.find((r) => r.table_name === 'T3');
assert.equal(t3run.seconds, 8 * 3600); assert.equal(t3run.sessions, 0);
assert.equal((await call('/operation/runs/update', 'POST', { run_key: t3run.run_key, opened_at: at('2026-11-02 15:00:00') / 1000, closed_at: at('2026-11-02 14:00:00') / 1000 }, boss)).status, 400);
assert.equal((await call('/operation/runs/update', 'POST', { run_key: t3run.run_key, opened_at: at('2026-11-02 15:00:00') / 1000, closed_at: at('2026-11-02 22:00:00') / 1000 }, boss)).status, 200);
assert.equal((await call('/report?from=2026-11-02&to=2026-11-02', 'GET', null, boss)).body.days[0].table_seconds, 19 * 3600 + 7 * 3600);
assert.equal((await call('/operation/runs/delete', 'POST', { run_key: t3run.run_key }, boss)).status, 200);
assert.equal((await call('/report?from=2026-11-02&to=2026-11-02', 'GET', null, boss)).body.days[0].table_seconds, 19 * 3600, 'T3 removed');

// History Log: master only; PPM actions, logins and fixes are all there.
assert.equal((await call('/audit', 'GET', null, maria2)).status, 403);
const log = (await call('/audit?limit=200', 'GET', null, boss)).body;
const acts = new Set(log.entries.map((e) => e.action));
for (const a of ['staff.login', 'ppm.table_open', 'ppm.table_close', 'ppm.seat', 'ppm.level', 'table.run', 'report.day']) assert.ok(acts.has(a), 'logged ' + a);
assert.ok(log.entries.some((e) => e.action === 'ppm.seat' && /Ann sat at T1 #2 · buy-in 8,000/.test(e.detail)));
assert.ok(log.actors.includes('Boss'));
const ppmOnly = (await call('/audit?category=ppm', 'GET', null, boss)).body.entries;
assert.ok(ppmOnly.length && ppmOnly.every((e) => e.action.startsWith('ppm.')));
await call('/login', 'POST', { username: 'Maria', password: 'nope' });
assert.equal((await call('/audit?category=login&q=Maria', 'GET', null, boss)).body.entries[0].action, 'staff.login_failed');
{ // ppmChanges: leave with cash-out, add chips, rest, seat and table moves.
  const { ppmChanges } = await import('./audit.mjs');
  const seat = (id, m, st = 'seated', buy = 1000, start = 'S') => ({ id, status: m ? st : 'idle', memberId: m || '', buyInAmount: buy, sessionStart: m ? start : null });
  const tb = (id, name, seats, sessions = []) => ({ id, name, isRunning: true, gameType: 'NLH', blinds: '50 / 100', seats: Array.from({ length: 9 }, (_, j) => seats[j + 1] || seat(j + 1)), sessions });
  const a = [tb(1, 'T1', { 1: seat(1, 'Wei'), 2: seat(2, 'Bob'), 3: seat(3, 'Ann'), 4: seat(4, 'Kim') }), tb(2, 'T2', {})];
  const b = [tb(1, 'T1', { 2: seat(2, 'Bob', 'rest'), 3: seat(3, 'Ann', 'seated', 3000), 6: seat(6, 'Kim') }, [{ seatId: 1, memberId: 'Wei', buyInAmount: 1000, cashOutAmount: 4000 }]), tb(2, 'T2', { 5: seat(5, 'Joe', 'seated', 2000) })];
  b[1].seats[6] = seat(7, 'Wei', 'seated', 4000, 'S2'); a[0].seats[0] = seat(1, 'Wei'); b[0].sessions = [{ seatId: 1, memberId: 'Wei', buyInAmount: 1000, cashOutAmount: 4000 }];
  const ch = ppmChanges(a, b).map((c) => c.action + ': ' + c.detail);
  assert.ok(ch.includes('ppm.change_table: Wei: T1 #1 → T2 #7 with 4,000 chips (cashed out 4,000 at T1)'), ch.join('\n'));
  assert.ok(ch.includes('ppm.change_seat: Kim: T1 #4 → T1 #6'));
  assert.ok(ch.includes('ppm.rest: Bob at T1 #2 on a break'));
  assert.ok(ch.includes('ppm.add_chips: Ann at T1 #3 added 2,000 · total 3,000'));
  assert.ok(ch.includes('ppm.seat: Joe sat at T2 #5 · buy-in 2,000'));
  assert.ok(!ch.some((c) => c.startsWith('ppm.leave')), 'a move is not a leave');
  const c = structuredClone(b); c[1].seats[4] = seat(5); c[1].sessions = [{ seatId: 5, memberId: 'Joe', buyInAmount: 2000, cashOutAmount: 500 }];
  assert.deepEqual(ppmChanges(b, c).map((x) => x.detail), ['Joe left T2 #5 · buy-in 2,000 · cash-out 500 · W/L −1,500']);
}

// Telegram lineup: any staff account; players counted by nationality.
{ tables[0].isRunning = true; tables[0].lastStartTime = clock; await save(); // T1 back on for the lineup
  await call('/members/000001', 'PUT', { nationality: 'Taiwanese' }, boss);
  const a = (await call('/announce', 'GET', null, maria2)).body;
  const t1 = a.tables.find((t) => t.name === 'T1');
  assert.ok(t1, JSON.stringify(a)); assert.equal(t1.number, '1'); assert.equal(t1.players, 2); assert.equal(t1.open_seats, 7);
  assert.deepEqual(t1.nationalities, [{ nationality: 'Taiwanese', count: 1 }, { nationality: '', count: 1 }]);
  assert.equal((await call('/announce', 'POST', { target: 'channel' }, maria2)).status, 200);
  let an = (await call('/announce', 'GET', null, maria2)).body;
  assert.equal(an.last.channel.actor, 'Maria'); assert.equal(an.last.group, null, 'group and channel tracked separately');
  await call('/announce', 'POST', { target: 'group' }, maria2);
  assert.equal((await call('/announce', 'GET', null, maria2)).body.last.group.actor, 'Maria'); }

// Bought in at the cage and waiting for a seat: counted on the waiting list in the Telegram post (never twice; chips on hold too).
{ const { waitCounts, lineupText } = await import('./operation.mjs');
  const now = Math.floor(clock / 1000), G = '50/100 NLH', G2 = '25/50 NLH';
  const mk = (id, blinds, full, open = true) => ({ id, name: 'T' + id, isRunning: open, blinds, gameType: 'NLH', seats: Array.from({ length: 9 }, (_, i) => ({ id: i + 1, status: full || i < 5 ? 'seated' : 'idle', memberId: full || i < 5 ? `P${id}-${i}` : '' })), sessions: [] });
  const jid = sql.prepare("SELECT id FROM members WHERE member_no='EV-000002'").get().id;
  const add = (id, at) => sql.prepare("INSERT INTO ppm_waiting(id,member_id,member_no,name,amount,status,created_at,created_by) VALUES(?,?,'EV-000002','Jiho',5000,'waiting',?,'t')").run(id, jid, at);
  const c = async (ts, q = []) => { const f = await waitCounts(env, ts, q, now); return [f(G), f(G2)].map((x) => [x.waiting, x.on_way]); };
  const one = [mk(1, '50/100', true)];
  assert.deepEqual(await c(one), [[0, 0], [0, 0]]);
  add(950, now - 600);
  assert.deepEqual(await c(one), [[1, 0], [0, 0]], 'bought in, no seat: 1 on the waiting list');
  assert.deepEqual(await c(one, [{ name: 'Jiho (000002)', game: G }, { name: 'Zed', game: G, onWay: true }]), [[1, 1], [0, 0]], 'already listed: once');
  assert.deepEqual(await c(one, [{ name: 'Jiho', member_no: 'EV-000002', game: G, onWay: true }]), [[1, 0], [0, 0]], 'was on the way, bought in: he is here');
  const sat = [mk(1, '50/100', true)]; sat[0].seats[0].memberId = 'EV-000002';
  assert.deepEqual(await c(sat), [[0, 0], [0, 0]], 'seated: not waiting');
  assert.deepEqual(await c([mk(1, '50/100', true, false)]), [[0, 0], [0, 0]], 'no table running');
  const last = sql.prepare("SELECT 1 FROM play_sessions WHERE member_id=? AND end_at>=?").get(jid, now - 12 * 3600);
  if (!last) assert.deepEqual(await c([mk(1, '50/100', true), mk(2, '25/50', false)]), [[0, 0], [1, 0]], 'two games: the table with an open seat');
  sql.prepare('INSERT INTO ppm_waiting_out(waiting_id,asked_at) VALUES(950,?)').run(now); assert.deepEqual(await c(one), [[0, 0], [0, 0]], 'not playing: not waiting'); sql.prepare('DELETE FROM ppm_waiting_out').run();
  sql.prepare("INSERT INTO ppm_holds(waiting_id,member_id,member_no,cage_player,amount,hold_entry,created_at,created_by) VALUES(950,?,'EV-000002','pj',5000,'h',?,'t')").run(jid, now);
  assert.deepEqual(await c(one), [[1, 0], [0, 0]], 'chips on hold count too');
  sql.prepare('DELETE FROM ppm_holds').run(); sql.prepare('DELETE FROM ppm_waiting').run();
  add(951, now - 13 * 3600); assert.deepEqual(await c(one), [[0, 0], [0, 0]], 'an old buy-in does not count'); sql.prepare('DELETE FROM ppm_waiting').run();
  // Through the API the bot reads.
  add(952, now - 60);
  const j = await (await worker.fetch(new Request('https://api.test/lineup?format=json'), env)).json(); assert.equal(j.tables.reduce((a, t) => a + t.waiting, 0), 1);
  assert.match(lineupText([{ ...j.tables[0], open_seats: 0, waiting: 1, on_way: 0 }]), /TABLE FULL – 1 ON THE WAITING LIST/); assert.ok(!/Jiho/.test(JSON.stringify(j)), 'no names');
  sql.prepare('DELETE FROM ppm_waiting').run(); }

// Public lineup text for the Telegram bot: no sign-in, no names.
{ const res = await worker.fetch(new Request('https://api.test/lineup'), env); const text = await res.text();
  assert.equal(res.status, 200); assert.match(text, /TABLE 1 50-100 NLH/); assert.match(text, /1 Taiwanese Player/); assert.ok(!/Wei|Ann|Jiho/.test(text), 'no names');
  const j = await (await worker.fetch(new Request('https://api.test/lineup?format=json'), env)).json(); assert.equal(j.text, text); assert.equal(j.tables[0].nationalities[0].nationality, 'Taiwanese'); }
{ // Business-day boundary rule.
  const { dayOpenFromRuns } = await import('./operation.mjs');
  const T = (x) => at(x) / 1000, run = (a, b) => ({ opened_at: T(a), closed_at: b ? T(b) : null });
  assert.equal(dayOpenFromRuns('2026-11-05', []), T('2026-11-05 12:00:00'), 'quiet day: noon');
  assert.equal(dayOpenFromRuns('2026-11-05', [run('2026-11-05 10:00:00', '2026-11-05 15:00:00')]), T('2026-11-05 10:00:00'), 'fresh morning opening');
  assert.equal(dayOpenFromRuns('2026-11-05', [run('2026-11-04 19:00:00', '2026-11-05 03:30:00'), run('2026-11-05 18:00:00')]), T('2026-11-05 12:00:00'), 'night ended before 06:00: noon');
  assert.equal(dayOpenFromRuns('2026-11-05', [run('2026-11-04 19:00:00', '2026-11-05 09:00:00')]), T('2026-11-05 12:00:00'), 'night ran to 09:00: still noon, and the morning stays with the night');
  assert.equal(dayOpenFromRuns('2026-11-05', [run('2026-11-04 19:00:00', '2026-11-05 13:30:00'), run('2026-11-05 18:00:00')]), T('2026-11-05 13:30:00'), 'night ran past noon: the day starts when it ends');
  assert.equal(dayOpenFromRuns('2026-11-05', [run('2026-11-04 19:00:00', '2026-11-05 07:00:00'), run('2026-11-05 07:30:00', '2026-11-05 11:00:00')]), T('2026-11-05 12:00:00'), 'a pause under an hour is the same game');
  assert.equal(dayOpenFromRuns('2026-11-05', [run('2026-11-04 19:00:00', '2026-11-05 07:00:00'), run('2026-11-05 09:30:00')]), T('2026-11-05 09:30:00'), 'closed, then a fresh opening');
  assert.ok(dayOpenFromRuns('2026-11-05', [run('2026-11-04 19:00:00')]) > T('2026-11-06 00:00:00'), 'night game still running: the day has not started');
}
// Bad Beat Jackpot ledger: the paper ledger of 11-01 … 11-04 (one total a day).
clock = at('2026-11-06 15:00:00'); await relogin(); const maria3 = (await call('/login', 'POST', { username: 'Maria', password: 'maria-pass' })).body.token;
assert.equal((await call('/report/bbj/opening', 'PUT', { day: '2026-11-01', main: '268,829.50', reserve: 72355.5 }, maria3)).status, 403, 'opening: master only');
assert.equal((await call('/report/bbj/opening', 'PUT', { day: '2026-11-01', main: '268,829.50', reserve: 72355.5 }, boss)).status, 200);
for (const [day, amt] of [['2026-11-01', '10,475'], ['2026-11-02', 29450], ['2026-11-03', '14,075.00'], ['2026-11-04', 28100]]) assert.equal((await call('/report/day/' + day, 'PUT', { bbj_amount: amt }, boss)).status, 200);
{
  const j = (await call('/report?from=2026-11-01&to=2026-11-04', 'GET', null, boss)).body.jackpot;
  const pick = (r) => [r.amount, r.taken, r.pot, r.to_main, r.to_reserve];
  assert.deepEqual(j.rows.map(pick), [[10475, 3142.5, 7332.5, 5132.75, 2199.75], [29450, 8835, 20615, 14430.5, 6184.5], [14075, 4222.5, 9852.5, 6896.75, 2955.75], [28100, 8430, 19670, 13769, 5901]], 'matches the paper ledger');
  assert.deepEqual([j.rows[0].pagcor, j.rows[0].cdc, j.rows[0].everest], [785.63, 157.13, 2199.74], 'admin fee 30%: Pagcor 25%, CDC 5%, Everest the rest (70%)');
  assert.equal(j.rows[0].main_balance, 273962.25); assert.equal(j.rows[0].reserve_balance, 74555.25, 'same as the board on 11-02');
  assert.deepEqual(j.balance, { main: 268829.5 + 40229, reserve: 72355.5 + 17241, as_of: '2026-11-04' });
  assert.equal(j.totals.amount, 82100); assert.equal(j.totals.taken, 24630); assert.equal(j.totals.pagcor, 6157.5); assert.equal(j.totals.cdc, 1231.5); assert.equal(j.totals.everest, 17241); assert.equal(j.totals.main, 40229); assert.equal(j.totals.reserve, 17241);
  const d = (await call('/report?from=2026-11-03&to=2026-11-04', 'GET', null, boss)).body;
  assert.equal(d.days[0].bbj_amount, 14075); assert.deepEqual(d.jackpot.before, { main: 268829.5 + 5132.75 + 14430.5, reserve: 72355.5 + 2199.75 + 6184.5 }, 'balance before the range');
}
{ // The casino's October memo: 344,550 collected → admin fee 103,365 → Pagcor 25,841.25 · CDC 5,168.25 · for disposition 72,355.50; balance 241,185.
  const { splitBbj } = await import('./report.mjs');
  const x = splitBbj(34455000);
  assert.deepEqual([x.taken, x.pagcor, x.cdc, x.everest, x.pot], [10336500, 2584125, 516825, 7235550, 24118500]);
}
// Jackpot hit on 11-05: Main is paid, 1st Reserved becomes the new Main; the day's box is added after.
assert.equal((await call('/report/bbj/payout', 'POST', { day: '2026-11-05', paid: 0 }, boss)).status, 400);
assert.equal((await call('/report/bbj/payout', 'POST', { day: '2026-11-05', paid: 309058.5, note: 'T2 quads lost to straight flush' }, boss)).status, 200);
assert.equal((await call('/report/day/2026-11-05', 'PUT', { bbj_amount: 10000 }, boss)).status, 200);
{
  const j = (await call('/report?from=2026-11-05&to=2026-11-05', 'GET', null, boss)).body.jackpot;
  assert.deepEqual(j.rows.map((r) => r.kind), ['payout', 'collect']);
  assert.equal(j.rows[0].main_balance, 89596.5); assert.equal(j.rows[0].reserve_balance, 0);
  assert.deepEqual(j.balance, { main: 89596.5 + 4900, reserve: 2100, as_of: '2026-11-05' });
  assert.equal(j.totals.paid, 309058.5);
  assert.equal((await call('/report/bbj/payout/' + j.rows[0].id, 'DELETE', null, maria3)).status, 403);
  assert.equal((await call('/report/bbj/payout/' + j.rows[0].id, 'DELETE', null, boss)).status, 200);
}
assert.equal((await call('/report/day/2026-11-05', 'PUT', { bbj_amount: '' }, boss)).status, 200, 'blank removes the entry');
assert.equal((await call('/report?from=2026-11-05&to=2026-11-05', 'GET', null, boss)).body.jackpot.rows.length, 0);
// Table insurance: odds by players/outs, max = min(pot, 1000 BB) ÷ odds (rounded down to 25), settle and the day's result.
{
  const cfg = (await call('/insurance/config', 'GET', null, maria3)).body;
  assert.equal(cfg.odds[3][7], 3.2); assert.equal(cfg.cap_bb, 1000);
  const sell = (b, tok = maria3) => call('/insurance', 'POST', { table: 'T2', blinds: '50 / 100', street: 'turn', pot: 'Main', players: 2, outs: 8, pot_amount: 30000, amount: 8550, ...b }, tok);
  assert.equal((await sell({ amount: 8575 })).status, 400, 'over the max');
  assert.equal((await sell({ outs: 16 })).status, 400, 'more than 15 outs not sold');
  assert.equal((await sell({ outs: 0 })).status, 400);
  const a = (await sell({})).body.ticket;
  assert.equal(a.odds, 3.5); assert.equal(a.max_buy, 8550); assert.equal(a.payout, 29925); assert.equal(a.result, 'pending');
  const capped = (await sell({ outs: 1, pot_amount: 500000, amount: 3325 })).body.ticket;
  assert.equal(capped.max_buy, 3325, '1000 BB cap: 100,000 ÷ 30'); assert.equal(capped.payout, 99750);
  const c = (await sell({ players: 3, outs: 4, pot: '1st Side', pot_amount: 14000, amount: 2000 })).body.ticket;
  assert.equal(c.odds, 7); assert.equal(c.pot, '1st Side');
  assert.equal((await call(`/insurance/${a.id}/settle`, 'POST', { card: 'Kh', hit: false }, maria3)).status, 200);
  assert.equal((await call(`/insurance/${a.id}/settle`, 'POST', { card: 'Kh', hit: true }, maria3)).status, 409, 'settled once');
  assert.equal((await call(`/insurance/${c.id}/settle`, 'POST', { card: '9c', hit: true }, maria3)).status, 200);
  assert.equal((await call(`/insurance/${capped.id}/void`, 'POST', { reason: 'test' }, maria3)).status, 403, 'staff cannot void');
  assert.equal((await call(`/insurance/${capped.id}/void`, 'POST', { reason: '' }, boss)).status, 400);
  assert.equal((await call(`/insurance/${capped.id}/void`, 'POST', { reason: 'Entered twice' }, boss)).status, 200);
  assert.equal((await call('/insurance/float', 'PUT', { day: '2026-11-04', balance: 178635, capital: 100000 }, maria3)).status, 403);
  assert.equal((await call('/insurance/float', 'PUT', { day: '2026-11-04', balance: 178635, capital: 100000 }, boss)).status, 200);
  const day = (await call('/insurance', 'GET', null, maria3)).body;
  assert.deepEqual([day.totals.tickets, day.totals.sold, day.totals.paid, day.totals.hits, day.totals.misses, day.totals.net], [2, 10550, 14000, 1, 1, 8550 - 14000]);
  assert.equal((await call('/insurance/range?from=2026-11-01&to=2026-11-30', 'GET', null, maria3)).status, 200, 'range: staff can see it');
  { const r = (await call('/insurance/range?from=2026-11-01&to=2026-11-30', 'GET', null, boss)).body;
    assert.equal(r.tickets.length, 3); assert.equal(r.days.length, 1); assert.equal(r.days[0].net, 8550 - 14000, 'hit: house pays 14,000 and takes no premium'); assert.equal(r.days[0].float_end, 178635 + 8550 - 14000); assert.equal(r.float.balance, r.days[0].float_end); }
  assert.deepEqual(day.float, { opening_day: '2026-11-04', opening: 178635, capital: 100000, balance: 178635 + 8550 - 14000 });
}
{ // Insurance corrections: supervisor asks with a reason, only the owner (master) decides, with a reason.
  const tk = (await call('/insurance', 'GET', null, maria3)).body.tickets.find((x) => x.result === 'hit');
  const ask = (b, tok = maria3) => call(`/insurance/${tk.id}/correct`, 'POST', b, tok);
  assert.equal((await ask({ result: 'miss' })).status, 400, 'reason needed');
  assert.equal((await ask({ result: 'hit', reason: 'x' })).status, 400, 'nothing changes');
  assert.equal((await ask({ result: 'bad', reason: 'x' })).status, 400);
  const c1 = (await ask({ result: 'miss', reason: 'Wrong card tapped: river was 2c, not 9c' })).body.correction;
  assert.equal(c1.status, 'pending'); assert.equal(c1.before.result, 'hit'); assert.equal(c1.after.result, 'miss');
  assert.equal((await ask({ result: 'void', reason: 'again' })).status, 409, 'one pending request per ticket');
  assert.equal((await call('/insurance/corrections?status=pending', 'GET', null, maria3)).body.corrections.length, 1);
  assert.equal((await call(`/insurance/corrections/${c1.id}/decide`, 'POST', { approve: true, note: 'ok' }, maria3)).status, 403, 'staff cannot decide');
  assert.equal((await call(`/insurance/corrections/${c1.id}/decide`, 'POST', { approve: true, note: '' }, boss)).status, 400, 'owner must write a reason');
  assert.equal((await call(`/insurance/corrections/${c1.id}/decide`, 'POST', { approve: true, note: 'Checked the video' }, boss)).status, 200);
  assert.equal((await call(`/insurance/corrections/${c1.id}/decide`, 'POST', { approve: false, note: 'x' }, boss)).status, 409, 'decided once');
  let day2 = (await call('/insurance', 'GET', null, maria3)).body;
  assert.equal(day2.tickets.find((x) => x.id === tk.id).result, 'miss');
  assert.equal(day2.totals.net, 8550 + 2000, 'both tickets now kept');
  assert.equal(day2.corrections[0].status, 'approved'); assert.equal(day2.corrections[0].decision_note, 'Checked the video');
  const c2 = (await ask({ amount: 1500, payout: 10500, reason: 'Bought 1,500 not 2,000' })).body.correction;
  assert.equal((await call(`/insurance/corrections/${c2.id}/decide`, 'POST', { approve: false, note: 'Ticket was right' }, boss)).status, 200);
  day2 = (await call('/insurance', 'GET', null, maria3)).body;
  assert.equal(day2.tickets.find((x) => x.id === tk.id).amount, 2000, 'rejected: no change');
  { // Cey and Geraldine (own logins) may decide too, but not their own request.
    const cey = (await call('/login', 'POST', { username: 'Cey', password: 'cey-pass' })).body.token;
    const ger = (await call('/login', 'POST', { username: 'GER', password: 'ger-pass' })).body.token;
    assert.equal((await call('/insurance', 'GET', null, cey)).body.can_decide, true);
    assert.equal((await call('/insurance', 'GET', null, maria3)).body.can_decide, false);
    const c4 = (await ask({ amount: 1800, payout: 12600, reason: 'Bought 1,800' }, cey)).body.correction;
    assert.equal((await call(`/insurance/corrections/${c4.id}/decide`, 'POST', { approve: false, note: 'mine' }, cey)).status, 403, 'not your own request');
    assert.equal((await call(`/insurance/corrections/${c4.id}/decide`, 'POST', { approve: false, note: 'Checked: 2,000 is right' }, ger)).status, 200, 'Geraldine decides');
    const c5 = (await ask({ amount: 1800, payout: 12600, reason: 'Bought 1,800' })).body.correction;
    assert.equal((await call(`/insurance/corrections/${c5.id}/decide`, 'POST', { approve: false, note: 'No' }, cey)).status, 200, 'Cey decides');
  }
  const c3 = (await ask({ result: 'void', reason: 'Hand was a misdeal' })).body.correction;
  await call(`/insurance/${tk.id}/void`, 'POST', { reason: 'changed meanwhile' }, boss);
  assert.equal((await call(`/insurance/corrections/${c3.id}/decide`, 'POST', { approve: true, note: 'ok' }, boss)).status, 409, 'ticket changed after the request');
}
{ // New = first game ever on that day: over all of history every member is new exactly once.
  const all = (await call('/report?from=2026-10-01&to=2026-11-10', 'GET', null, boss)).body;
  assert.equal(all.totals.new_members, all.totals.unique_members, 'each member is new once, on their first day');
  assert.ok(all.days.every((r) => r.new_members <= r.members), 'new players are among that day\'s members');
}
{ // Player groups use business days: a session after midnight stays on the night it started.
  const m = sql.prepare("SELECT id, group_id FROM members LIMIT 1").get() || (sql.prepare("INSERT INTO members(member_no,nickname,status,created_at,updated_at,group_id) VALUES('EV-000900','Late','active',1,1,'hee') RETURNING id, group_id").get());
  sql.prepare("INSERT INTO table_runs(run_key,table_name,opened_at,closed_at,game_type,blinds) VALUES('T9|night','T9',?,?,'NLH','50 / 100')").run(at('2026-10-20 20:00:00') / 1000, at('2026-10-21 03:00:00') / 1000);
  sql.prepare("INSERT INTO play_sessions(session_key,member_id,member_ref,group_id,play_date,table_name,seat,game_type,blinds,start_at,end_at,active_seconds,rest_seconds,created_at) VALUES('T9|1|late|x|y',?,'late',?,'2026-10-21','T9',1,'NLH','50 / 100',?,?,3600,0,1)")
    .run(m.id, 'hee', at('2026-10-21 01:00:00') / 1000, at('2026-10-21 02:00:00') / 1000);
  const secs = async (d) => (await call(`/groups/summary?from=${d}&to=${d}`, 'GET', null, boss)).body.total_seconds;
  assert.equal(await secs('2026-10-20'), 3600, 'after-midnight session counts on the night it started');
  assert.equal(await secs('2026-10-21'), 0, 'not on the next calendar day');
}
{ // Table report: one table, players merged, group at sit-down, share of playing hours, buy-in and rake; groups by players then hours.
  const m = sql.prepare("SELECT member_id id FROM play_sessions WHERE session_key='T9|1|late|x|y'").get();
  sql.prepare("INSERT INTO play_sessions(session_key,member_id,member_ref,group_id,play_date,table_name,seat,game_type,blinds,start_at,end_at,active_seconds,rest_seconds,buy_in,created_at) VALUES('T9|2|late2|x|y',?,'late',?,'2026-10-20','T9',2,'NLH','50 / 100',?,?,1800,0,5000,1)")
    .run(m.id, 'hee', at('2026-10-20 21:00:00') / 1000, at('2026-10-20 21:30:00') / 1000);
  sql.prepare("INSERT INTO play_sessions(session_key,member_id,member_ref,group_id,play_date,table_name,seat,game_type,blinds,start_at,end_at,active_seconds,rest_seconds,buy_in,created_at) VALUES('T9|5|Walk-in|x|y',NULL,'Walk-in',NULL,'2026-10-20','T9',5,'NLH','50 / 100',?,?,5400,0,20000,1)")
    .run(at('2026-10-20 22:00:00') / 1000, at('2026-10-20 23:30:00') / 1000);
  assert.equal((await call('/report/table?table=T9&from=2026-10-20&to=2026-10-20', 'GET', null, maria3)).status, 200, 'table report: staff can see it');
  assert.equal((await call('/report/table?table=&from=2026-10-20&to=2026-10-20', 'GET', null, boss)).status, 400);
  const tr = (await call('/report/table?table=T9&from=2026-10-20&to=2026-10-20', 'GET', null, boss)).body;
  assert.equal(tr.table_seconds, 7 * 3600, 'T9 20:00 → 03:00 on the night it opened');
  assert.equal(tr.players.length, 2, 'two sessions of the same member merge into one row');
  const me = tr.players.find((p) => p.matched);
  assert.equal(me.seconds, 3600 + 1800); assert.equal(me.sessions, 2); assert.equal(me.segments.length, 2); assert.equal(me.buy_in, 5000);
  assert.deepEqual(tr.groups.map((g) => [g.name, g.players, g.seconds]), [['Hee', 1, 5400], ['No group', 1, 5400]].sort((a, b) => b[1] - a[1] || b[2] - a[2]));
  assert.equal(Math.round(tr.players.reduce((a, p) => a + p.share, 0) * 1000), 1000, 'shares add up to 100%');
  assert.equal(tr.totals.seconds, 10800); assert.equal(tr.totals.buy_in, 25000); assert.equal(tr.rake, null);
  assert.equal((await call('/report/day/2026-10-20', 'PUT', { tables: { T9: '14,000' } }, boss)).status, 200);
  const tr2 = (await call('/report/table?table=T9&from=2026-10-20&to=2026-10-20', 'GET', null, boss)).body;
  assert.deepEqual(tr2.rake, { amount: 14000, days: 1, per_hour: 2000 }, 'rake 14,000 over 7 table hours');
  assert.equal((await call('/report/table?table=T9&from=2026-10-21&to=2026-10-21', 'GET', null, boss)).body.players.length, 0);
}
console.log('PASS operation: staff see, managers correct, noon cut-off, early opening, live tables, operating and table hours, visitors, buy-in live + finished, cash-out, history, report with revenue/BBJ/levels, BBJ ledger split + payout, table insurance, master table-run fixes, history log, telegram lineup, public lineup text, business day across the night');
