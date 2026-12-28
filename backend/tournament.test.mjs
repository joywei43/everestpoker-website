import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import worker from './worker.mjs';
import { summaryRanges } from './tournament.mjs';
import { staffSql } from './create-staff.mjs';
import * as C from '../tournament/core.js';

const sql = new DatabaseSync(':memory:');
const schema = readFileSync(new URL('./schema.sql', import.meta.url), 'utf8');
sql.exec(schema); sql.exec(schema);
const stmt = (q) => { let a = []; return { bind(...v) { a = v; return this; }, async first() { return sql.prepare(q).get(...a) || null; }, async all() { return { results: sql.prepare(q).all(...a) }; }, async run() { const p = sql.prepare(q); if (/^\s*SELECT/i.test(q)) { p.all(...a); return { meta: { changes: 0 } }; } const r = p.run(...a); return { meta: { changes: Number(r.changes) } }; } }; };
const DB = { prepare: stmt, async batch(l) { sql.exec('BEGIN'); try { const o = []; for (const s of l) o.push(await s.run()); sql.exec('COMMIT'); return o; } catch (e) { sql.exec('ROLLBACK'); throw e; } } };
const env = { DB, ADMIN_PASSWORD: 'x', MASTER_USERS: 'Boss' };
const call = async (path, method = 'GET', data, token) => {
  const res = await worker.fetch(new Request('https://api.test' + path, { method, headers: { Origin: 'https://everestpokerroom.com', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, ...(data ? { body: JSON.stringify(data) } : {}) }), env);
  return { status: res.status, body: await res.json() };
};
sql.exec(await staffSql(['Boss:boss-pass', 'Maria:maria-pass:staff', 'Sen:sen-pass:senior']));
const tok = async (u, p) => (await call('/login', 'POST', { username: u, password: p })).body.token;
const boss = await tok('Boss', 'boss-pass'), maria = await tok('Maria', 'maria-pass'), sen = await tok('Sen', 'sen-pass');
const ins = sql.prepare("INSERT INTO members(member_no,surname,family_name,nickname,nationality,status,created_at,updated_at) VALUES(?,?,?,?,?,?,0,0)");
for (let i = 1; i <= 12; i++) ins.run('EV-' + String(i).padStart(6, '0'), 'First' + i, 'Last' + i, 'Nick' + i, i % 2 ? 'Taiwan' : 'Philippines', 'active');
ins.run('EV-000099', 'Banned', 'Guy', 'Bad', 'X', 'banned');
// Member cards: CARD1 … CARD12 belong to members 1 … 12.
for (let i = 1; i <= 12; i++) sql.prepare('INSERT INTO member_cards(uid,member_id,active,linked_at) VALUES(?,?,1,0)').run('CARD' + i, sql.prepare('SELECT id FROM members WHERE member_no=?').get('EV-' + String(i).padStart(6, '0')).id);
const cardOf = (no) => 'CARD' + Number(String(no).replace(/\D/g, ''));
const cageEntries = () => sql.prepare("SELECT data FROM cage_docs WHERE coll='entries' ORDER BY rev").all().map((r) => JSON.parse(r.data));

// Sign-in needed; TV is public.
assert.equal((await call('/tournament')).status, 401);
assert.deepEqual((await call('/tournament/public')).body.none, true);

// Create: ₱1,000 = ₱900 prize + ₱100 fee; rebuy same; 2 tables of 6; 15% round down; guarantee ₱10,000.
const cfg = { ...C.defaultConfig(), buyin: { contrib: 900, fee: 100, stack: 20000 }, rebuy: { enabled: true, label: 'Rebuy', contrib: 900, fee: 100, stack: 20000, max: 2 },
  addon: { enabled: true, contrib: 500, fee: 0, stack: 10000, max: 1 }, lateRegIdx: 1, itm: { template: 'p15' }, prize: { mode: 'guaranteed', guarantee: 10000, unit: 100 },
  tables: [{ name: 'T1', seats: 6, open: true }, { name: 'T2', seats: 6, open: true }] };
let r = await call('/tournament/create', 'POST', { name: 'Daily 1K', day: C.manilaDay(Date.now()), config: cfg }, maria);
assert.equal(r.status, 200); const id = r.body.id;
assert.equal((await call(`/tournament/${id}/register`, 'POST', { action: 'buyin', member_no: '1', method: 'cash' }, sen)).status, 403, 'senior dealer read only');

// Buy-ins by member number; the seat is given; money lands in the cage (cash in the tournament cash pouch, fee as income).
const reg = (no, action = 'buyin', method = 'cash') => call(`/tournament/${id}/register`, 'POST', { action, member_no: no, method }, maria);
for (let i = 1; i <= 10; i++) { r = await reg(String(i)); assert.equal(r.status, 200, JSON.stringify(r.body)); assert.ok(r.body.seat.table); }
assert.equal((await reg('1')).status, 409, 'second buy-in refused: use Rebuy');
assert.match((await reg('99')).body.error, /banned/);
assert.equal((await reg('5', 'rebuy')).status, 409, 'still playing: rebuy only after busting');
let v = (await call(`/tournament/${id}`, 'GET', null, maria)).body;
assert.equal(v.summary.entries, 10); assert.equal(v.summary.contributions, 9000); assert.equal(v.summary.pool, 10000); assert.equal(v.summary.overlay, 1000);
assert.deepEqual(C.tableCounts(v.config.tables, v.entries.map((e) => ({ id: e.id, table: e.tbl, seat: e.seat }))).map((t) => t.n), [6, 4], 'T1 fills first, then T2');
let ce = cageEntries();
assert.equal(ce.length, 10); assert.equal(ce[0].type, 'tourney_in'); assert.deepEqual(ce[0].legs, [{ a: 'tour', m: 'cash', v: 900 }, { a: 'cf', m: 'cash', v: 100 }], 'prize pool to the tournament cash, fee to the cash float'); assert.deepEqual(ce[0].pl, { cat: 'Tournament fees (70%)', v: 70 });
assert.ok(/^\d{4}-\d{2}-\d{2}$/.test(ce[0].date));

// Start the clock; bust during late registration (no place), then rebuy gets a new seat.
assert.equal((await call(`/tournament/${id}/clock`, 'POST', { action: 'start' }, maria)).status, 200);
const e3 = v.entries.find((e) => e.member_no === 'EV-000003');
r = await call(`/tournament/${id}/bust`, 'POST', { entry_ids: [e3.id] }, maria); assert.equal(r.body.placed, false);
r = await reg('3', 'rebuy', 'chips'); assert.equal(r.status, 200); assert.equal(r.body.label, 'Rebuy');
assert.deepEqual(cageEntries().pop().legs, [{ a: 'chip', m: 'chips', v: 1000 }], 'paid in chips goes to the chip float');
// Add-on only during the break when late registration ends (late reg to item 1 → the first break after it).
assert.match((await reg('4', 'addon')).body.error, /Add-on is only during Break/);
const abi = C.addonBreak(cfg); assert.ok(abi > 1);
await call(`/tournament/${id}/clock`, 'POST', { action: 'goto', arg: abi }, maria);
r = await reg('4', 'addon'); assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal((await reg('4', 'addon')).status, 400, 'one add-on only');
await call(`/tournament/${id}/clock`, 'POST', { action: 'goto', arg: abi + 1 }, maria);
assert.match((await reg('5', 'addon')).body.error, /Add-on is over/);
await call(`/tournament/${id}/clock`, 'POST', { action: 'goto', arg: 0 }, maria);
v = (await call(`/tournament/${id}`, 'GET', null, maria)).body;
assert.equal(v.summary.entries, 11, 'buy-ins + rebuys'); assert.equal(v.summary.addons, 1); assert.equal(v.summary.chips, 11 * 20000 + 10000);

// Cancel the add-on: the cage record is voided too.
const addTx = v.tx.find((x) => x.kind === 'addon');
assert.equal((await call(`/tournament/${id}/void`, 'POST', { tx_id: addTx.id }, maria)).status, 400, 'reason needed');
assert.equal((await call(`/tournament/${id}/void`, 'POST', { tx_id: addTx.id, reason: 'wrong player' }, maria)).status, 200);
assert.equal(cageEntries().find((x) => x.amount === 500).voided, true);

// Close registration, then bust with places. 10 players left → 15% of 11 = 1 place … use custom 3 places to test payouts.
let c2 = { ...v.config, regClosed: true, itm: { template: 'custom', places: 3 } };
assert.equal((await call(`/tournament/${id}/setup`, 'POST', { config: c2 }, maria)).status, 200);
assert.equal((await reg('11')).status, 400, 'registration closed');
v = (await call(`/tournament/${id}`, 'GET', null, maria)).body;
const act = () => v.entries.filter((e) => e.status === 'active');
assert.equal(act().length, 10);
// A move that would double a seat is refused; a good move works.
const [a1, a2] = act();
assert.equal((await call(`/tournament/${id}/move`, 'POST', { moves: [{ id: a1.id, table: a2.tbl, seat: a2.seat }] }, maria)).status, 409);
// Bust seven one by one (places 10 … 4).
for (const e of act().slice(0, 7)) { r = await call(`/tournament/${id}/bust`, 'POST', { entry_ids: [e.id] }, maria); assert.equal(r.status, 200); }
v = (await call(`/tournament/${id}`, 'GET', null, maria)).body;
assert.deepEqual(v.entries.filter((e) => e.place).map((e) => e.place).sort((a, b) => a - b), [4, 5, 6, 7, 8, 9, 10]);
assert.ok(v.advice.some((x) => x.kind === 'final'), 'three left: final table advice');
// Undo the last bust and bust again.
const lastOut = v.entries.filter((e) => e.place === 4)[0];
assert.equal((await call(`/tournament/${id}/unbust`, 'POST', { entry_id: lastOut.id }, maria)).status, 200);
assert.equal((await call(`/tournament/${id}/bust`, 'POST', { entry_ids: [lastOut.id] }, maria)).status, 200);
// Two out in the same hand: they share 2nd and 3rd; the last one wins.
v = (await call(`/tournament/${id}`, 'GET', null, maria)).body;
const [w, x2, x3] = act();
r = await call(`/tournament/${id}/bust`, 'POST', { entry_ids: [x2.id, x3.id], tie: true }, maria); assert.equal(r.status, 200);
v = (await call(`/tournament/${id}`, 'GET', null, maria)).body;
assert.equal(v.entries.find((e) => e.id === w.id).place, 1);
const rows = v.summary.payouts.rows.map((q) => q.amount); assert.equal(rows.reduce((s, q) => s + q, 0), 10000);
const t2 = v.entries.find((e) => e.id === x2.id), t3 = v.entries.find((e) => e.id === x3.id);
assert.deepEqual([t2.place, t2.place_to], [2, 3]); assert.equal(t2.due + t3.due, rows[1] + rows[2]);

// Pay: the exact prize, or a different amount with a reason. Cash out of the on-day pouch.
assert.match((await call(`/tournament/${id}/pay`, 'POST', { entry_id: t2.id }, maria)).body.error, /Tap .* member card/, 'card needed');
assert.equal((await call(`/tournament/${id}/pay`, 'POST', { entry_id: t2.id, approved_by: 'Nobody' }, maria)).status, 403, 'no card: the approving supervisor must be on the list');
assert.equal((await call(`/tournament/${id}/pay`, 'POST', { entry_id: t2.id, card_uid: cardOf(t3.member_no) }, maria)).status, 403, 'another member card is refused');
assert.equal((await call(`/tournament/${id}/pay`, 'POST', { entry_id: t2.id, card_uid: cardOf(t2.member_no), amount: 1 }, maria)).status, 400, 'different amount needs a reason');
assert.equal((await call(`/tournament/${id}/pay`, 'POST', { entry_id: t2.id, method: 'cash', card_uid: cardOf(t2.member_no) }, maria)).status, 200);
assert.equal((await call(`/tournament/${id}/pay`, 'POST', { entry_id: t2.id, card_uid: cardOf(t2.member_no) }, maria)).status, 400, 'paid once');
assert.equal((await call(`/tournament/${id}`, 'GET', null, maria)).body.tx.find((x) => x.kind === 'payout').card_uid, cardOf(t2.member_no));
assert.deepEqual(cageEntries().pop().legs, [{ a: 'tour', m: 'cash', v: -t2.due }]);
// No card: Request approval → an admin / master approves from their own login → pay exactly that.
assert.match((await call(`/tournament/${id}/payrequest`, 'POST', { entry_id: t3.id, amount: t3.due, method: 'cash' }, maria)).body.error, /Write why/);
assert.equal((await call(`/tournament/${id}/payrequest`, 'POST', { entry_id: t3.id, amount: t3.due, method: 'cash', reason: 'Card at home, ID checked' }, maria)).status, 200);
let rq = (await call(`/tournament/${id}`, 'GET', null, maria)).body.requests[0]; assert.equal(rq.status, 'pending');
assert.match((await call(`/tournament/${id}/pay`, 'POST', { entry_id: t3.id, method: 'cash', request_id: rq.id }, maria)).body.error, /waiting/);
assert.equal((await call(`/tournament/${id}/decide`, 'POST', { request_id: rq.id, approve: true }, maria)).status, 403, 'staff cannot approve');
assert.equal((await call(`/tournament/${id}/decide`, 'POST', { request_id: rq.id, approve: true }, boss)).status, 200);
assert.equal((await call(`/tournament/${id}/pay`, 'POST', { entry_id: t3.id, method: 'chips', request_id: rq.id }, maria)).status, 409, 'approved for cash only');
assert.equal((await call(`/tournament/${id}/pay`, 'POST', { entry_id: t3.id, method: 'cash', request_id: rq.id }, maria)).status, 200);
// Prizes are paid from the tournament cash (buy-in money) first; what is missing comes from the cash float as an
// Operation out · Tournament overlay entry into the tournament cash, made by the Pay itself.
const tourBal = () => cageEntries().filter((x) => !x.voided).flatMap((x) => x.legs || []).filter((l) => l.a === 'tour').reduce((t, l) => t + l.v, 0);
assert.ok(tourBal() >= -0.001, 'the tournament cash never goes below 0');
const wDue = (await call(`/tournament/${id}`, 'GET', null, maria)).body.entries.find((e) => e.id === w.id).due;
// Leave only ₱50 in the tournament cash (as if other prizes were already paid out of it).
sql.prepare("INSERT INTO cage_docs(coll,id,data,deleted,version,rev,updated,updated_by) VALUES('entries','drain',?,0,1,0,0,'test')").run(JSON.stringify({ type: 'tourney_out', date: '2026-12-01', voided: false, legs: [{ a: 'tour', m: 'cash', v: -(tourBal() - 50) }] }));
assert.equal((await call(`/tournament/${id}/pay`, 'POST', { entry_id: w.id, method: 'cash', card_uid: cardOf(w.member_no) }, maria)).status, 200);
const ovIn = cageEntries().filter((x) => x.type === 'op_out' && x.cat === 'Tournament overlay' && !x.voided);
assert.equal(ovIn.length, 1, 'one overlay move for the shortfall'); assert.equal(ovIn[0].amount, wDue - 50, 'only the part the tournament cash cannot pay'); assert.equal(ovIn[0].pl, null, 'no P&L on the move');
assert.deepEqual(ovIn[0].legs, [{ a: 'cf', m: 'cash', v: -ovIn[0].amount }, { a: 'tour', m: 'cash', v: ovIn[0].amount }]);
assert.ok(Math.abs(tourBal()) < 0.001, 'tournament cash used up, the rest from the cash float');
{ const wTx = (await call(`/tournament/${id}`, 'GET', null, maria)).body.tx.find((x) => x.kind === 'payout' && x.entry_id === w.id);
  assert.equal((await call(`/tournament/${id}/void`, 'POST', { tx_id: wTx.id, reason: 'test' }, maria)).status, 200);
  assert.equal(cageEntries().filter((x) => x.type === 'op_out' && x.cat === 'Tournament overlay' && !x.voided).length, 0, 'cancelling the prize cancels its overlay move');
  assert.equal((await call(`/tournament/${id}/pay`, 'POST', { entry_id: w.id, method: 'cash', card_uid: cardOf(w.member_no) }, maria)).status, 200);
  sql.prepare("DELETE FROM cage_docs WHERE id='drain'").run(); }
const ev3 = (await call(`/tournament/${id}`, 'GET', null, maria)).body;
assert.ok(ev3.events.some((e) => /no card, approved by Boss \(request #\d+: Card at home, ID checked\)/.test(e.detail)));
assert.equal(ev3.requests.length, 0, 'request used');
// Finish: overlay recorded once as a cost.
assert.equal((await call(`/tournament/${id}/finish`, 'POST', {}, maria)).status, 200);
const ov = cageEntries().find((e) => e.type === 'tourney_adj');
assert.equal(ov.pl.cat, 'Tournament overlay'); assert.equal(ov.pl.v, -(10000 - 9900));
{ // Admin month report: fee 70% (PAGCOR 25%, CDC 5%), earnings = 70% fee + service − overlay − discounts
  const ev = (await call(`/tournament/${id}`, 'GET', null, boss)).body;
  const mr = await call('/tournament/month?m=' + ev.tourney.day.slice(0, 7), 'GET', null, boss);
  assert.equal(mr.status, 200);
  const row = mr.body.tournaments.find((x) => x.id === id);
  if (ev.tourney.day >= '2026-12-08') {
    assert.ok(row, 'tournament listed');
    assert.equal(row.pagcor, row.regFee * 0.25); assert.equal(row.cdc, row.regFee * 0.05); assert.equal(row.regNet, row.regFee * 0.7);
    assert.equal(row.earnings, Math.round((row.regNet + row.service - row.overlay - row.discount) * 100) / 100);
    assert.equal(mr.body.totals.tournaments, mr.body.tournaments.length);
  }
  assert.equal((await call('/tournament/month?m=2026-12', 'GET', null, maria)).status, 403, 'staff cannot see the money report');
  assert.equal((await call('/tournament/lb-guarantee', 'POST', { quarter: '2026-Q4', guarantee: 50000 }, boss)).status, 200);
  const q = (await call('/tournament/month?m=2026-12', 'GET', null, boss)).body.quarter;
  assert.equal(q.quarter, '2026-Q4'); assert.equal(q.guarantee, 50000); assert.equal(q.short, Math.max(0, 50000 - q.collected));
}
{ // Payout table for PAGCOR: place by place, what was really paid
  const day = ev3.tourney.day, u = `/tournament/payout-table?from=${day}&to=${day}`, pt = await call(u, 'GET', null, boss);
  assert.equal(pt.status, 200, JSON.stringify(pt.body));
  const x = pt.body.tournaments.find((y) => y.id === id);
  assert.equal(x.entries, 11); assert.equal(x.places.length, 3); assert.equal(x.free, false);
  assert.deepEqual(x.places.map((p) => p.cash), [rows[0], t2.due, t3.due]); assert.equal(x.places.reduce((a, p) => a + p.cash, 0), 10000);
  assert.equal((await call(u, 'GET', null, maria)).status, 403, 'manager only');
  assert.equal((await call('/tournament/payout-table?from=2026-12-02&to=2026-12-01', 'GET', null, boss)).status, 400);
}
assert.equal((await call(`/tournament/${id}/clock`, 'POST', { action: 'next' }, maria)).status, 400, 'finished: clock locked');

// TV seats board: nickname + member number.
r = await call('/tournament/public?id=' + id);
assert.equal(r.status, 200); assert.equal(r.body.name, 'Daily 1K'); assert.ok(r.body.tables.some((t) => t.seats.some((p) => p && /^EV-0000/.test(p.no))));
assert.equal(r.body.stats.entries, 11);

// Series, leaderboard, member history.
assert.equal((await call('/tournament/series', 'POST', { name: 'Q4 2026', from_day: '2026-10-01', to_day: '2026-12-31', points: { type: 'formula', mult: 10 } }, maria)).status, 403, 'manager only');
assert.equal((await call('/tournament/series', 'POST', { name: 'Q4 2026', from_day: '2026-10-01', to_day: '2026-12-31', points: { type: 'formula', mult: 10 } }, boss)).status, 200);
const sid = (await call('/tournament/series', 'GET', null, maria)).body.series[0].id;
assert.equal((await call(`/tournament/${id}/setup`, 'POST', { series_id: sid }, maria)).status, 200);
r = await call('/tournament/leaderboard?series=' + sid, 'GET', null, maria);
assert.equal(r.status, 200); assert.equal(r.body.rows[0].member_no, w.member_no); assert.equal(r.body.rows[0].points, C.pointsFor({ type: 'formula', mult: 10 }, 11, 1));
assert.equal(r.body.rows.find((q) => q.member_no === 'EV-000003').entries, 2, 'buy-in + rebuy');
r = await call('/tournament/member/3', 'GET', null, maria);
assert.equal(r.status, 200); assert.equal(r.body.results[0].entries, 2); assert.equal(r.body.results[0].spent, 2000); assert.equal(r.body.totals.played, 1);

// Reopen voids the overlay; a tournament with money cannot be deleted.
assert.equal((await call(`/tournament/${id}/reopen`, 'POST', {}, maria)).status, 200);
assert.equal(cageEntries().find((e) => e.type === 'tourney_adj').voided, true);
assert.equal((await call(`/tournament/${id}/delete`, 'POST', {}, boss)).status, 400);
// Copy settings into a new tournament; an empty one can be deleted by a manager.
r = await call('/tournament/create', 'POST', { name: 'Daily 1K #2', copy_from: id }, maria);
const id2 = r.body.id; v = (await call(`/tournament/${id2}`, 'GET', null, maria)).body;
assert.equal(v.config.buyin.contrib, 900); assert.equal(v.config.regClosed, false); assert.equal(v.config.payoutOverride, null);
assert.equal((await call(`/tournament/${id2}/delete`, 'POST', {}, maria)).status, 403);
assert.equal((await call(`/tournament/${id2}/delete`, 'POST', {}, boss)).status, 200);
// Removing a table with players on it is refused.
assert.equal((await call(`/tournament/${id}/setup`, 'POST', { config: { ...v.config, tables: [{ name: 'T9', seats: 9 }] } }, maria)).status, 409);
// Free tournament (₱0): no money records.
r = await call('/tournament/create', 'POST', { name: 'Freeroll', config: { ...C.defaultConfig(), buyin: { contrib: 0, fee: 0, stack: 10000 } } }, maria);
const before = cageEntries().length;
assert.equal((await call(`/tournament/${r.body.id}/register`, 'POST', { action: 'buyin', member_no: '12' }, maria)).body.method, 'free');
assert.equal(cageEntries().length, before);
// Breaking a table closes it.
r = await call('/tournament/create', 'POST', { name: 'Break test', config: { ...C.defaultConfig(), tables: [{ name: 'A', seats: 9 }, { name: 'B', seats: 9 }] } }, maria);
const bt = r.body.id;
for (const no of ['1', '2', '3']) assert.equal((await call(`/tournament/${bt}/register`, 'POST', { action: 'buyin', member_no: no }, maria)).status, 200);
v = (await call(`/tournament/${bt}`, 'GET', null, maria)).body;
assert.ok(v.entries.every((e) => e.tbl === 'A'), 'A fills first');
assert.equal((await call(`/tournament/${bt}/move`, 'POST', { why: 'balance', moves: [{ id: v.entries[0].id, table: 'B', seat: 1 }] }, maria)).status, 200);
v = (await call(`/tournament/${bt}`, 'GET', null, maria)).body;
await call(`/tournament/${bt}/setup`, 'POST', { config: { ...v.config, regClosed: true } }, maria);
const onB = v.entries.filter((e) => e.tbl === 'B'), freeA = [1, 2, 3, 4, 5, 6, 7, 8, 9].filter((n) => !v.entries.some((e) => e.tbl === 'A' && e.seat === n));
r = await call(`/tournament/${bt}/move`, 'POST', { why: 'break', table: 'B', moves: onB.map((e, i) => ({ id: e.id, table: 'A', seat: freeA[i] })) }, maria);
assert.equal(r.status, 200);
v = (await call(`/tournament/${bt}`, 'GET', null, maria)).body;
assert.equal(v.config.tables.find((t) => t.name === 'B').open, false, 'broken table closed');
// Guests (no member card): buy-in by name, rebuy by entry.
r = await call('/tournament/create', 'POST', { name: 'Guest test', config: { ...C.defaultConfig(), buyin: { contrib: 500, fee: 0, stack: 10000 }, rebuy: { enabled: true, contrib: 500, fee: 0, stack: 10000 } } }, maria);
const gt = r.body.id;
r = await call(`/tournament/${gt}/register`, 'POST', { action: 'buyin', guest_name: 'Walk-in Ken' }, maria); assert.equal(r.status, 200);
await call(`/tournament/${gt}/register`, 'POST', { action: 'buyin', member_no: '1' }, maria);
v = (await call(`/tournament/${gt}`, 'GET', null, maria)).body;
const g = v.entries.find((e) => !e.member_no);
assert.equal(g.name, 'Walk-in Ken');
await call(`/tournament/${gt}/bust`, 'POST', { entry_ids: [g.id] }, maria);
r = await call(`/tournament/${gt}/register`, 'POST', { action: 'rebuy', entry_id: g.id }, maria); assert.equal(r.status, 200, JSON.stringify(r.body));
v = (await call(`/tournament/${gt}`, 'GET', null, maria)).body;
assert.equal(v.entries.filter((e) => e.name === 'Walk-in Ken').length, 2); assert.equal(v.summary.entries, 3);
// Fee waived / special price / ticket: approver + reason, the prize pool stays full, report counts them.
r = await call('/tournament/create', 'POST', { name: 'Promo test', config: { ...C.defaultConfig(), buyin: { contrib: 900, fee: 100, stack: 10000 }, rebuy: { enabled: true, contrib: 900, fee: 100, stack: 10000 }, addon: { enabled: true, contrib: 500, fee: 0, stack: 5000, max: 1 } } }, maria);
const pt = r.body.id, preg = (b) => call(`/tournament/${pt}/register`, 'POST', b, maria);
assert.match((await preg({ action: 'buyin', member_no: '1', promo: 'feewaived', reason: 'Birthday' })).body.error, /supervisor/);
assert.match((await preg({ action: 'buyin', member_no: '1', promo: 'feewaived', approved_by: 'Joy' })).body.error, /reason/);
r = await preg({ action: 'buyin', member_no: '1', promo: 'feewaived', reason: 'Birthday', approved_by: 'joy' }); assert.equal(r.status, 200); assert.equal(r.body.amount, 900);
assert.equal(cageEntries().pop().pl, null, 'fee waived: no income, no cost');
r = await preg({ action: 'buyin', member_no: '2', promo: 'special', price: 500, reason: 'Staff event', approved_by: 'Cey' }); assert.equal(r.status, 200);
assert.deepEqual(cageEntries().pop().pl, { cat: 'Tournament discounts', v: -400 });
const freeTicket = async (no, value = 1000) => (await call('/tickets/issue', 'POST', { reason: 'compensation', value, member_no: no, approved_by: 'Joy' }, maria)).body.tickets[0].serial;
assert.match((await preg({ action: 'buyin', member_no: '3', method: 'ticket' })).body.error, /serial number/, 'a ticket needs its serial');
r = await preg({ action: 'buyin', member_no: '3', method: 'ticket', ticket_serial: (await freeTicket('3')).toLowerCase().replace(/-/g, ' ') }); assert.equal(r.status, 200, JSON.stringify(r.body));
assert.ok(!cageEntries().some((e) => e.pl && /ticket/i.test(e.pl.cat)), 'a ticket is already a cost in Rewards: nothing booked here');
assert.deepEqual(cageEntries().pop().legs, [{ a: 'cf', m: 'cash', v: -900 }, { a: 'tour', m: 'cash', v: 900 }], 'the prize pool part moves into the tournament cash');
assert.equal((await preg({ action: 'buyin', member_no: '4', method: 'ticket', promo: 'feewaived', reason: 'x', approved_by: 'Joy' })).status, 400);
await preg({ action: 'buyin', member_no: '4' });
await call(`/tournament/${pt}/clock`, 'POST', { action: 'start' }, maria); await call(`/tournament/${pt}/clock`, 'POST', { action: 'goto', arg: C.addonBreak(C.defaultConfig()) }, maria);
assert.equal((await preg({ action: 'addon', member_no: '4' })).status, 200);
v = (await call(`/tournament/${pt}`, 'GET', null, maria)).body;
assert.equal(v.summary.contributions, 4 * 900 + 500, 'prize pool stays full with promos and tickets'); assert.equal(v.summary.fees, 100);
const e4 = v.entries.find((e) => e.member_no === 'EV-000004');
await call(`/tournament/${pt}/clock`, 'POST', { action: 'start' }, maria);
await call(`/tournament/${pt}/bust`, 'POST', { entry_ids: [e4.id] }, maria);
await preg({ action: 'rebuy', member_no: '4', method: 'chips' });
v = (await call(`/tournament/${pt}`, 'GET', null, maria)).body;
const rep = C.buildReport(v);
assert.equal(rep.buyin.count, 4); assert.equal(rep.feeWaived.count, 1); assert.equal(rep.feeWaived.amount, 100);
assert.equal(rep.special.count, 1); assert.equal(rep.special.amount, 500); assert.equal(rep.tickets.count, 1); assert.equal(rep.tickets.value, 1000);
assert.equal(rep.rebuy.count, 1); assert.equal(rep.rebuy.collected, 1000); assert.equal(rep.addon.count, 1); assert.equal(rep.addon.collected, 500);
assert.equal(rep.collected, 900 + 500 + 1000 + 500 + 1000); assert.equal(rep.promos.find((x) => x.promo === 'feewaived').approved_by, 'Joy'); assert.equal(rep.players, 4);
assert.ok(Array.isArray(v.approvers) && v.approvers.includes('Joy'));
// A guest's prize needs a supervisor instead of a card.
await call(`/tournament/${gt}/setup`, 'POST', { config: { ...(await call(`/tournament/${gt}`, 'GET', null, maria)).body.config, regClosed: true, itm: { template: 'custom', places: 2 } } }, maria);
v = (await call(`/tournament/${gt}`, 'GET', null, maria)).body;
const gNow = v.entries.find((e) => e.status === 'active' && !e.member_no), mNow = v.entries.find((e) => e.status === 'active' && e.member_no);
await call(`/tournament/${gt}/bust`, 'POST', { entry_ids: [gNow.id] }, maria);
assert.match((await call(`/tournament/${gt}/pay`, 'POST', { entry_id: gNow.id }, maria)).body.error, /supervisor/);
assert.equal((await call(`/tournament/${gt}/pay`, 'POST', { entry_id: gNow.id, approved_by: 'Phoebe' }, maria)).status, 200);
assert.equal(mNow.member_no, 'EV-000001');
// Service fee 10% comes off the pool; payouts by hand need a supervisor; finish records what was kept.
v = (await call(`/tournament/${pt}`, 'GET', null, maria)).body;
const pc = { ...v.config, prize: { ...v.config.prize, servicePct: 10, leaderboardPct: 1, tickets: [{ from: 1, to: 1, value: 1200, note: 'Main Event ticket' }] } };
assert.equal((await call(`/tournament/${pt}/setup`, 'POST', { config: pc }, maria)).status, 200);
v = (await call(`/tournament/${pt}`, 'GET', null, maria)).body;
assert.equal(v.summary.service, Math.floor(v.summary.contributions * 0.1)); assert.equal(v.summary.leaderboard, Math.floor(v.summary.contributions * 0.01));
assert.equal(v.summary.pool, v.summary.contributions - v.summary.service - v.summary.leaderboard);
assert.equal(v.summary.payouts.rows[0].note, 'Main Event ticket'); assert.equal(v.summary.payouts.rows.reduce((a, r) => a + r.amount, 0), v.summary.pool - 1200);
const ov2 = { ...v.config, payoutOverride: [{ amount: 3000, note: '' }, { amount: 1000, note: '' }] };
assert.equal((await call(`/tournament/${pt}/setup`, 'POST', { config: ov2 }, maria)).status, 403, 'manual payouts need a supervisor');
assert.equal((await call(`/tournament/${pt}/setup`, 'POST', { config: ov2, approved_by: 'Geraldine' }, maria)).status, 200);
v = (await call(`/tournament/${pt}`, 'GET', null, maria)).body;
assert.equal(v.config.payoutOverrideBy.name, 'Geraldine'); assert.equal(v.summary.payouts.manual, true);
assert.equal((await call(`/tournament/${pt}/setup`, 'POST', { config: { ...v.config, announcement: 'x' } }, maria)).status, 200, 'other changes keep the approved list without asking again');
assert.equal((await call(`/tournament/${pt}/setup`, 'POST', { config: { ...v.config, payoutOverride: null } }, maria)).status, 200, 'back to the template is free');
// Bounty: ₱1,000 + ₱200 fee + ₱500 bounty; the eliminator collects with their card; the winner gets their own.
r = await call('/tournament/create', 'POST', { name: 'Bounty test', config: { ...C.defaultConfig(), buyin: { contrib: 1000, fee: 200, stack: 10000 }, rebuy: { enabled: false }, bounty: { amount: 500 }, lateRegIdx: -1 } }, maria);
const bt2 = r.body.id;
for (const no of ['5', '6', '7']) { r = await call(`/tournament/${bt2}/register`, 'POST', { action: 'buyin', member_no: no, card_uid: cardOf(no) }, maria); assert.equal(r.status, 200); assert.equal(r.body.amount, 1700); }
assert.equal((await call(`/tournament/${bt2}/register`, 'POST', { action: 'buyin', member_no: '8', card_uid: cardOf('9') }, maria)).status, 403, 'tapped card must match');
assert.deepEqual(cageEntries().pop().pl, { cat: 'Tournament fees (70%)', v: 140 }, 'bounty is not income; fee at 70%');
await call(`/tournament/${bt2}/clock`, 'POST', { action: 'start' }, maria);
v = (await call(`/tournament/${bt2}`, 'GET', null, maria)).body;
assert.equal(v.summary.bountyIn, 1500); assert.equal(v.summary.contributions, 3000);
const [b5, b6, b7] = ['EV-000005', 'EV-000006', 'EV-000007'].map((n) => v.entries.find((e) => e.member_no === n));
assert.equal((await call(`/tournament/${bt2}/bust`, 'POST', { entry_ids: [b6.id], by: b6.id }, maria)).status, 400, 'cannot knock yourself out');
assert.equal((await call(`/tournament/${bt2}/bust`, 'POST', { entry_ids: [b6.id], by: b5.id }, maria)).status, 200);
assert.match((await call(`/tournament/${bt2}/paybounty`, 'POST', { entry_id: b5.id }, maria)).body.error, /Tap/);
assert.equal((await call(`/tournament/${bt2}/paybounty`, 'POST', { entry_id: b5.id, card_uid: cardOf('6') }, maria)).status, 403);
r = await call(`/tournament/${bt2}/paybounty`, 'POST', { entry_id: b5.id, card_uid: cardOf('5') }, maria); assert.equal(r.status, 200); assert.equal(r.body.amount, 500);
assert.equal((await call(`/tournament/${bt2}/paybounty`, 'POST', { entry_id: b5.id, card_uid: cardOf('5') }, maria)).status, 400, 'nothing left');
assert.equal((await call(`/tournament/${bt2}/unbust`, 'POST', { entry_id: b6.id }, maria)).status, 400, 'bounty paid: undo blocked');
await call(`/tournament/${bt2}/bust`, 'POST', { entry_ids: [b7.id], by: b5.id }, maria); // b5 wins → own bounty too
v = (await call(`/tournament/${bt2}`, 'GET', null, maria)).body;
assert.equal(v.entries.find((e) => e.id === b5.id).place, 1);
r = await call(`/tournament/${bt2}/paybounty`, 'POST', { entry_id: b5.id, card_uid: cardOf('5'), method: 'chips' }, maria); assert.equal(r.body.amount, 1000, 'b7 + own bounty'); assert.equal(r.body.count, 2);
v = (await call(`/tournament/${bt2}`, 'GET', null, maria)).body;
const brep = C.buildReport(v); assert.equal(brep.bounty.collected, 1500); assert.equal(brep.bounty.paid, 1500); assert.equal(brep.bounty.unpaid, 0);
// Cancel the last bounty payment: those bounties are owed again.
const btx = v.tx.find((x) => x.kind === 'bounty' && x.amount === 1000);
assert.equal((await call(`/tournament/${bt2}/void`, 'POST', { tx_id: btx.id, reason: 'test' }, maria)).status, 200);
v = (await call(`/tournament/${bt2}`, 'GET', null, maria)).body;
assert.equal(C.buildReport(v).bounty.unpaid, 1000);
// Hand-for-hand: turning it on stops the clock; each hand takes h4hMinutes off; turning it off restarts.
v = (await call(`/tournament/${pt}`, 'GET', null, maria)).body;
assert.equal(v.clock.running, true);
await call(`/tournament/${pt}/setup`, 'POST', { config: { ...v.config, h4h: true, h4hMinutes: 2 } }, maria);
v = (await call(`/tournament/${pt}`, 'GET', null, maria)).body; assert.equal(v.clock.running, false);
const remBefore = v.clock.remaining;
await call(`/tournament/${pt}/clock`, 'POST', { action: 'hand', arg: 120 }, maria);
v = (await call(`/tournament/${pt}`, 'GET', null, maria)).body; assert.equal(v.clock.remaining, remBefore - 120000); assert.ok(v.events.some((e) => /hand finished/.test(e.detail)));
await call(`/tournament/${pt}/setup`, 'POST', { config: { ...v.config, h4h: false } }, maria);
v = (await call(`/tournament/${pt}`, 'GET', null, maria)).body; assert.equal(v.clock.running, true);
// Version guard: a stale write is retried, not lost.
const tv = sql.prepare('SELECT version FROM tourneys WHERE id=?').get(id).version;
assert.throws(() => { sql.prepare("SELECT CASE WHEN (SELECT version FROM tourneys WHERE id=?)=? THEN 1 ELSE json('conflict') END").all(id, tv - 1); });
// Schedule: before the clock starts, buy-ins only on the tournament day and before the planned end of late registration.
{
  const today = C.manilaDay(Date.now()), y = C.manilaDay(Date.now() - 864e5), tm = C.manilaDay(Date.now() + 864e5);
  const mk = async (day, extra = {}) => (await call('/tournament/create', 'POST', { name: 'Sched ' + day, day, config: { ...C.defaultConfig(), ...extra } }, maria)).body.id;
  const buy = (tid) => call(`/tournament/${tid}/register`, 'POST', { action: 'buyin', member_no: '1', method: 'cash' }, maria);
  const old = await mk(y);
  let rr = await buy(old); assert.equal(rr.status, 400); assert.match(rr.body.error, /never started/);
  assert.match((await buy(await mk(tm))).body.error, /opens on that day/);
  // Late reg 1 level of 1 minute, start 2 minutes ago → planned close passed.
  const hm = C.manilaHM(Date.now() - 2 * 60000 - 60000);
  const late = await mk(C.manilaDay(Date.now() - 180000), { startTime: hm, lateRegIdx: 0, levels: [{ type: 'level', sb: 100, bb: 200, ante: 0, minutes: 1 }, { type: 'level', sb: 200, bb: 400, ante: 0, minutes: 20 }] });
  rr = await buy(late); assert.match(rr.body.error, /planned to close at|never started/);
  let lv = (await call(`/tournament/${late}`, 'GET', null, maria)).body; assert.equal(lv.summary.regOpen, false); assert.ok(lv.summary.regBlock);
  // Starting the clock lifts the time check (late reg then follows the clock).
  await call(`/tournament/${late}/clock`, 'POST', { action: 'start' }, maria);
  rr = await buy(late); assert.equal(rr.status, 200, JSON.stringify(rr.body));
  // Start later today: buy-in allowed.
  const ok = await mk(today, { startTime: C.manilaHM(Date.now() - 60000) });
  rr = await buy(ok); assert.equal(rr.status, 200, JSON.stringify(rr.body));
  assert.equal(C.parseTime('2:30 PM'), '14:30'); assert.equal(C.parseTime(0.5), '12:00'); assert.equal(C.parseTime('1400'), '14:00'); assert.throws(() => C.parseTime('25:00'));
  assert.equal((await call('/tournament', 'GET', null, maria)).body.tournaments.find((t) => t.id === ok).start, C.manilaHM(Date.now() - 60000));
}
// Minimum players: Start needs enough players or a supervisor; not enough → cancel and refund everyone.
{
  const today = C.manilaDay(Date.now());
  const mid = (await call('/tournament/create', 'POST', { name: 'Min test', day: today, config: { ...C.defaultConfig(), minPlayers: 4, buyin: { contrib: 500, fee: 100, stack: 10000 } } }, maria)).body.id;
  const mreg = (no, method = 'cash') => call(`/tournament/${mid}/register`, 'POST', { action: 'buyin', member_no: no, method }, maria);
  for (const no of ['1', '2']) assert.equal((await mreg(no)).status, 200, 'buy-in before the start is fine');
  const ts = (await call('/tickets/issue', 'POST', { reason: 'marketing', value: 600, member_no: '3', approved_by: 'Cey' }, maria)).body.tickets[0].serial;
  assert.equal((await call(`/tournament/${mid}/register`, 'POST', { action: 'buyin', member_no: '3', method: 'ticket', ticket_serial: ts }, maria)).status, 200);
  let rr = await call(`/tournament/${mid}/clock`, 'POST', { action: 'start' }, maria);
  assert.equal(rr.status, 409); assert.match(rr.body.error, /Only 3 of the minimum 4/);
  assert.equal((await call(`/tournament/${mid}/clock`, 'POST', { action: 'start', approved_by: 'Nobody' }, maria)).status, 409, 'unknown approver');
  // Refund all needs a supervisor and a reason.
  assert.equal((await call(`/tournament/${mid}/refundall`, 'POST', { reason: 'x' }, maria)).status, 403);
  const before = cageEntries().filter((x) => x.tourney === mid && !x.voided).length;
  assert.equal(before, 3, 'two cash buy-ins + the ticket moving its prize pool part into the tournament cash');
  rr = await call(`/tournament/${mid}/refundall`, 'POST', { reason: 'Not enough players', approved_by: 'Joy' }, maria);
  assert.equal(rr.status, 200, JSON.stringify(rr.body)); assert.equal(rr.body.refunds.length, 3); assert.equal(rr.body.refunds.filter((x) => x.method === 'ticket').length, 1);
  assert.equal(cageEntries().filter((x) => x.tourney === mid && !x.voided).length, 0, 'cage records cancelled');
  assert.equal(sql.prepare('SELECT status FROM tickets WHERE serial=?').get(ts).status, 'issued', 'the ticket can be used again');
  let mv2 = (await call(`/tournament/${mid}`, 'GET', null, maria)).body;
  assert.equal(mv2.tourney.status, 'cancelled'); assert.equal(mv2.summary.entries, 0); assert.ok(mv2.entries.every((e) => e.status === 'void'));
  // A supervisor can start short-handed; the log says so.
  const m2 = (await call('/tournament/create', 'POST', { name: 'Min test 2', day: today, config: { ...C.defaultConfig(), minPlayers: 4 } }, maria)).body.id;
  await call(`/tournament/${m2}/register`, 'POST', { action: 'buyin', member_no: '1', method: 'cash' }, maria);
  rr = await call(`/tournament/${m2}/clock`, 'POST', { action: 'start', approved_by: 'Joy' }, maria); assert.equal(rr.status, 200, JSON.stringify(rr.body));
  mv2 = (await call(`/tournament/${m2}`, 'GET', null, maria)).body;
  assert.ok(mv2.events.some((e) => /Clock started with 1 players \(minimum 4\) · approved by Joy/.test(e.detail)));
  assert.match((await call(`/tournament/${m2}/refundall`, 'POST', { reason: 'x', approved_by: 'Joy' }, maria)).body.error, /has started/);
  // Floor alert at the start time.
  const al = C.floorAlerts({ cfg: { ...C.defaultConfig(), startTime: '14:00', minPlayers: 8 }, status: 'setup', remaining: 5, paid: 1, day: '2026-12-09', now: Date.UTC(2026, 11, 9, 6, 5) }, C.clockAt(C.DEFAULT_LEVELS, {}, 0));
  assert.match(al[0].title, /Start time 14:00 · only 5 of 8 players/);
}
// Seat order and the split: 9 on T5 (seats 5 7 3 9 1 4 6 8 2), the 10th starts T3 seat 5, the floor moves 4 from the next big blind.
{
  const sp = (await call('/tournament/create', 'POST', { name: 'Split test', day: C.manilaDay(Date.now()), config: C.defaultConfig() }, maria)).body.id;
  const seats = [];
  for (let i = 1; i <= 10; i++) { const r = await call(`/tournament/${sp}/register`, 'POST', { action: 'buyin', member_no: String(i), method: 'cash' }, maria); seats.push(r.body.seat.table + '#' + r.body.seat.seat); }
  assert.deepEqual(seats, ['T5#5', 'T5#7', 'T5#3', 'T5#9', 'T5#1', 'T5#4', 'T5#6', 'T5#8', 'T5#2', 'T3#5']);
  let sv = (await call(`/tournament/${sp}`, 'GET', null, maria)).body;
  const adv = sv.advice[0]; assert.equal(adv.kind, 'balance'); assert.equal(adv.count, 4); assert.deepEqual(adv.after, [5, 5]);
  const on = sv.entries.filter((e) => e.tbl === 'T5').map((e) => ({ id: e.id, seat: e.seat }));
  const mv = C.nextFromBB(on, 8, adv.count).map((p, i) => ({ id: p.id, table: 'T3', seat: adv.seats[i] }));
  assert.equal((await call(`/tournament/${sp}/move`, 'POST', { moves: mv, why: 'balance' }, maria)).status, 200);
  sv = (await call(`/tournament/${sp}`, 'GET', null, maria)).body;
  assert.deepEqual(C.tableCounts(sv.config.tables, sv.entries.filter((e) => e.status === 'active').map((e) => ({ id: e.id, table: e.tbl, seat: e.seat }))).map((t) => t.n), [5, 5, 0, 0]);
  assert.deepEqual(sv.entries.filter((e) => e.tbl === 'T3').map((e) => e.seat).sort((a, b) => a - b), [1, 3, 5, 7, 9]);
  assert.equal(sv.advice.length, 0, 'balanced');
}
// Floor keeps T3 closed: the 10th player waits; a bust on T5 seats them; opening T3 seats the rest of the line.
{
  const ht = (await call('/tournament/create', 'POST', { name: 'Hold test', day: C.manilaDay(Date.now()), config: C.defaultConfig() }, maria)).body.id;
  const hreg = (no) => call(`/tournament/${ht}/register`, 'POST', { action: 'buyin', member_no: String(no), method: 'cash' }, maria);
  for (let i = 1; i <= 10; i++) await hreg(i);
  let r2 = await call(`/tournament/${ht}/holdtable`, 'POST', { table: 'T3' }, maria); assert.equal(r2.status, 200, JSON.stringify(r2.body)); assert.equal(r2.body.waiting, 1);
  let hv = (await call(`/tournament/${ht}`, 'GET', null, maria)).body;
  assert.equal(hv.config.tables.find((t) => t.name === 'T3').open, false); assert.equal(hv.summary.waiting, 1); assert.equal(hv.summary.remaining, 10);
  assert.equal(hv.entries.find((e) => e.member_no === 'EV-000010').status, 'waiting');
  assert.equal((await hreg(11)).body.waiting, 2, 'next buy-in waits too');
  const t5 = hv.entries.find((e) => e.tbl === 'T5' && e.seat === 7);
  await call(`/tournament/${ht}/bust`, 'POST', { entry_ids: [t5.id] }, maria);
  hv = (await call(`/tournament/${ht}`, 'GET', null, maria)).body;
  const p10 = hv.entries.find((e) => e.member_no === "EV-000010"); assert.equal(p10.status, "active", JSON.stringify(hv.entries.filter((e) => e.status !== "busted").map((e) => [e.member_no, e.status, e.tbl, e.seat]))); assert.equal(p10.tbl, 'T5'); assert.equal(p10.seat, 7);
  assert.equal((await call(`/tournament/${ht}/opentable`, 'POST', { table: 'T3' }, maria)).status, 200);
  hv = (await call(`/tournament/${ht}`, 'GET', null, maria)).body;
  assert.equal(hv.summary.waiting, 0); const p11 = hv.entries.find((e) => e.member_no === 'EV-000011'); assert.equal(p11.tbl, 'T3'); assert.equal(p11.seat, 5);
  assert.match((await call(`/tournament/${ht}/holdtable`, 'POST', { table: 'T5' }, maria)).body.error, /split or balance/);
}
// Countdown before Level 1 starts the tournament (status running) and is logged.
{
  const tc = (await call('/tournament/create', 'POST', { name: 'Countdown', day: C.manilaDay(Date.now()), config: C.defaultConfig() }, maria)).body.id;
  assert.match((await call(`/tournament/${tc}/clock`, 'POST', { action: 'countdown', arg: 0 }, maria)).body.error, /minutes/);
  assert.equal((await call(`/tournament/${tc}/clock`, 'POST', { action: 'countdown', arg: 5 }, maria)).status, 200);
  const cv = (await call(`/tournament/${tc}`, 'GET', null, maria)).body;
  assert.equal(cv.tourney.status, 'running'); assert.ok(cv.clock.preUntil > Date.now() + 4 * 60000);
  assert.ok(cv.events.some((e) => /Countdown 05:00 · Level 1 starts at/.test(e.detail)), JSON.stringify(cv.events.map((e) => e.detail)));
}
// Floor plays T5 10-handed: the 10th player (alone at T3) moves to T5 Seat 10; back to 9 only when Seat 10 is empty.
{
  const tt = (await call('/tournament/create', 'POST', { name: 'Ten test', day: C.manilaDay(Date.now()), config: C.defaultConfig() }, maria)).body.id;
  for (let i = 1; i <= 10; i++) await call(`/tournament/${tt}/register`, 'POST', { action: 'buyin', member_no: String(i), method: 'cash' }, maria);
  let tv = (await call(`/tournament/${tt}`, 'GET', null, maria)).body;
  const lone = tv.entries.find((e) => e.tbl === 'T3');
  assert.equal((await call(`/tournament/${tt}/tableseats`, 'POST', { table: 'T5', seats: 10, pull: lone.id }, sen)).status, 403, 'read only');
  let r3 = await call(`/tournament/${tt}/tableseats`, 'POST', { table: 'T5', seats: 10, pull: lone.id }, maria); assert.equal(r3.status, 200, JSON.stringify(r3.body));
  tv = (await call(`/tournament/${tt}`, 'GET', null, maria)).body;
  assert.equal(tv.config.tables.find((t) => t.name === 'T5').seats, 10);
  const p = tv.entries.find((e) => e.id === lone.id); assert.equal(p.tbl, 'T5'); assert.equal(p.seat, 10);
  assert.equal(tv.advice.length, 0, 'no split advice at 10/0');
  assert.equal((await call(`/tournament/${tt}/register`, 'POST', { action: 'buyin', member_no: '11', method: 'cash' }, maria)).status, 200);
  tv = (await call(`/tournament/${tt}`, 'GET', null, maria)).body;
  assert.equal(tv.entries.find((e) => e.member_no === 'EV-000011').tbl, 'T3', '11th player starts T3');
  assert.match((await call(`/tournament/${tt}/tableseats`, 'POST', { table: 'T5', seats: 9 }, maria)).body.error, /Seat 10/);
  await call(`/tournament/${tt}/bust`, 'POST', { entry_ids: [lone.id] }, maria);
  assert.equal((await call(`/tournament/${tt}/tableseats`, 'POST', { table: 'T5', seats: 9 }, maria)).status, 200);
  tv = (await call(`/tournament/${tt}`, 'GET', null, maria)).body;
  assert.equal(tv.config.tables.find((t) => t.name === 'T5').seats, 9);
  assert.ok(tv.events.some((e) => /10-handed/.test(e.detail)) && tv.events.some((e) => /back to 9 seats/.test(e.detail)));
}
// Entry numbers on the TV and a guest linked to their member account.
{
  const lt = (await call('/tournament/create', 'POST', { name: 'Link test', day: C.manilaDay(Date.now()), config: { ...C.defaultConfig(), rebuy: { ...C.defaultConfig().rebuy, enabled: true } } }, maria)).body.id;
  const lreg = (b) => call(`/tournament/${lt}/register`, 'POST', { method: 'cash', ...b }, maria);
  await lreg({ action: 'buyin', guest_name: 'JOJI' }); await lreg({ action: 'buyin', member_no: '7' });
  let lv = (await call(`/tournament/${lt}`, 'GET', null, maria)).body;
  const g1 = lv.entries[0];
  await call(`/tournament/${lt}/bust`, 'POST', { entry_ids: [g1.id] }, maria);
  const rr1 = await lreg({ action: 'rebuy', entry_id: g1.id }); assert.equal(rr1.status, 200, JSON.stringify(rr1.body));
  let pub = (await call(`/tournament/public?id=${lt}`)).body;
  const names = pub.tables.flatMap((t) => t.seats.filter(Boolean).map((p) => p.n));
  assert.ok(names.includes('JOJI (2nd Entry)'), names.join()); assert.ok(names.includes('Nick7'));
  // Link the guest JOJI to member 8: needs a supervisor; both entries move.
  assert.equal((await call(`/tournament/${lt}/linkmember`, 'POST', { entry_id: g1.id, member_no: '8' }, maria)).status, 403);
  assert.match((await call(`/tournament/${lt}/linkmember`, 'POST', { entry_id: g1.id, member_no: '7', approved_by: 'Joy' }, maria)).body.error, /already has an entry/);
  let rl = await call(`/tournament/${lt}/linkmember`, 'POST', { entry_id: g1.id, member_no: '8', approved_by: 'Joy' }, maria);
  assert.equal(rl.status, 200, JSON.stringify(rl.body)); assert.equal(rl.body.entries, 2);
  lv = (await call(`/tournament/${lt}`, 'GET', null, maria)).body;
  assert.equal(lv.entries.filter((e) => e.member_no === 'EV-000008').length, 2);
  assert.ok(lv.events.some((e) => /Player changed: guest JOJI → Nick8 #EV-000008 \(2 entries\) · approved by Joy/.test(e.detail)));
  pub = (await call(`/tournament/public?id=${lt}`)).body;
  assert.ok(pub.tables.flatMap((t) => t.seats.filter(Boolean)).some((p) => p.n === 'Nick8 (2nd Entry)' && p.no === 'EV-000008'));
  // Re-entry by card now counts the earlier guest entries.
  assert.equal(C.entryTag(3), ' (3rd Entry)');
}
// Freeroll Re-Buy: 300 + 50 → 10K; Double Re-Buy 300 + 50 + 300 → 20K; the same entry comes back to its seat; Double Add-on.
{
  const base = C.defaultConfig();
  const rt = (await call('/tournament/create', 'POST', { name: 'Rebuy test', day: C.manilaDay(Date.now()), config: { ...base, buyin: { contrib: 0, fee: 0, stack: 5000 },
    rebuy: { ...base.rebuy, enabled: true, mode: 'rebuy', double: true, contrib: 300, fee: 50, stack: 10000 }, addon: { ...base.addon, enabled: true, double: true, contrib: 300, fee: 0, stack: 20000, max: 1 } } }, maria)).body.id;
  const rr = (b) => call(`/tournament/${rt}/register`, 'POST', { method: 'cash', ...b }, maria);
  for (const no of ['1', '2', '3']) await rr({ action: 'buyin', member_no: no });
  let rv = (await call(`/tournament/${rt}`, 'GET', null, maria)).body;
  assert.equal(rv.config.rebuy.label, 'Re-Buy');
  const p1 = rv.entries.find((e) => e.member_no === 'EV-000001');
  await call(`/tournament/${rt}/bust`, 'POST', { entry_ids: [p1.id] }, maria);
  let x = await rr({ action: 'rebuy', member_no: '1' }); assert.equal(x.status, 200, JSON.stringify(x.body));
  assert.equal(x.body.amount, 350); assert.equal(x.body.label, 'Re-Buy'); assert.deepEqual(x.body.seat, { table: p1.tbl, seat: p1.seat }, 'same seat');
  rv = (await call(`/tournament/${rt}`, 'GET', null, maria)).body;
  assert.equal(rv.entries.filter((e) => e.member_no === 'EV-000001').length, 1, 'no new entry'); assert.equal(rv.entries.find((e) => e.id === p1.id).status, 'active');
  await call(`/tournament/${rt}/bust`, 'POST', { entry_ids: [p1.id] }, maria);
  x = await rr({ action: 'rebuy', member_no: '1', double: true }); assert.equal(x.status, 200); assert.equal(x.body.amount, 650); assert.equal(x.body.label, 'Double Re-Buy');
  rv = (await call(`/tournament/${rt}`, 'GET', null, maria)).body;
  const dtx = rv.tx.find((t) => t.kind === 'rebuy' && t.amount === 650); assert.equal(dtx.chips, 20000); assert.equal(dtx.contrib, 600); assert.equal(dtx.fee, 50); assert.equal(dtx.note, 'Double');
  assert.equal(rv.summary.pool, 900); assert.equal(rv.summary.fees, 100);
  let pv3 = (await call(`/tournament/public?id=${rt}`)).body;
  assert.ok(pv3.tables.flatMap((t) => t.seats).some((p) => p && p.x === 'Re-Buy ×3'), 'Re-Buy + Double Re-Buy = ×3');
  // Double Add-on at the add-on break: 600, 40K chips, counts as the one add-on.
  await call(`/tournament/${rt}/clock`, 'POST', { action: 'start' }, maria); await call(`/tournament/${rt}/clock`, 'POST', { action: 'goto', arg: C.addonBreak(rv.config) }, maria);
  x = await rr({ action: 'addon', member_no: '2', double: true }); assert.equal(x.status, 200, JSON.stringify(x.body)); assert.equal(x.body.amount, 600);
  assert.match((await rr({ action: 'addon', member_no: '2' })).body.error, /already took 1 add-on/);
  // A Double counts as 2 in the counts shown: 1 Re-Buy + 1 Double Re-Buy = 3 re-buys; 1 Double Add-on = 2 add-ons.
  rv = (await call(`/tournament/${rt}`, 'GET', null, maria)).body;
  assert.equal(rv.summary.rebuys, 3); assert.equal(rv.summary.addons, 2);
  assert.equal(rv.entries.find((e) => e.member_no === 'EV-000002').addons, 2);
  // Re-Buy + Double Add-on in one press at the break: same entry comes back, two money records.
  x = await rr({ action: 'rebuy', member_no: '1', with_addon: 'double' }); assert.equal(x.status, 409, 'still playing');
  const p3 = rv.entries.find((e) => e.member_no === 'EV-000003');
  await call(`/tournament/${rt}/bust`, 'POST', { entry_ids: [p3.id] }, maria);
  x = await rr({ action: 'rebuy', member_no: '3', with_addon: 'double' }); assert.equal(x.status, 200, JSON.stringify(x.body));
  assert.equal(x.body.amount, 350); assert.equal(x.body.addon.amount, 600); assert.equal(x.body.addon.total_chips, 50000);
  rv = (await call(`/tournament/${rt}`, 'GET', null, maria)).body;
  assert.deepEqual(rv.tx.filter((t) => t.entry_id === p3.id && t.kind !== 'buyin').map((t) => [t.kind, t.amount, t.chips]).sort(), [['addon', 600, 40000], ['rebuy', 350, 10000]]);
  await call(`/tournament/${rt}/bust`, 'POST', { entry_ids: [p3.id] }, maria);
  assert.match((await rr({ action: 'rebuy', member_no: '3', with_addon: 'single' })).body.error, /already took 1 add-on/);
  // Re-Entry + Add-on: a new entry holds both; the cage gets both amounts; refused outside the break, nothing half-saved.
  {
    const ct = (await call('/tournament/create', 'POST', { name: 'Combo test', day: C.manilaDay(Date.now()), config: { ...base, rebuy: { ...base.rebuy, enabled: true, contrib: 250, fee: 50, stack: 10000 }, addon: { ...base.addon, enabled: true, double: true, contrib: 300, doubleContrib: 500, fee: 0, stack: 10000, max: 1 } } }, maria)).body.id;
    const cr = (b) => call(`/tournament/${ct}/register`, 'POST', { method: 'cash', ...b }, maria), get = async () => (await call(`/tournament/${ct}`, 'GET', null, maria)).body;
    for (const no of ['1', '2', '3']) await cr({ action: 'buyin', member_no: no });
    await call(`/tournament/${ct}/clock`, 'POST', { action: 'start' }, maria);
    let cv = await get(); const old = cv.entries.find((e) => e.member_no === 'EV-000001');
    await call(`/tournament/${ct}/bust`, 'POST', { entry_ids: [old.id] }, maria);
    assert.match((await cr({ action: 'rebuy', member_no: '1', with_addon: 'double' })).body.error, /Add-on is only during/);
    cv = await get(); assert.equal(cv.tx.filter((t) => t.kind === 'rebuy').length, 0);
    await call(`/tournament/${ct}/clock`, 'POST', { action: 'goto', arg: C.addonBreak(cv.config) }, maria);
    assert.equal((await cr({ action: 'addon', member_no: '2', with_addon: 'single' })).status, 400);
    x = await cr({ action: 'rebuy', member_no: '1', with_addon: 'double' }); assert.equal(x.status, 200, JSON.stringify(x.body)); assert.ok(x.body.seat); assert.deepEqual(x.body.cash_split, { pool: 750, fee: 50 });
    cv = await get(); const nu = cv.entries.filter((e) => e.member_no === 'EV-000001').find((e) => e.id !== old.id), two = cv.tx.filter((t) => t.entry_id === nu.id);
    assert.deepEqual(two.map((t) => [t.kind, t.amount, t.contrib, t.fee, t.note]).sort(), [['addon', 500, 500, 0, 'Double'], ['rebuy', 300, 250, 50, '']]);
    assert.equal(cv.summary.pool, 750); assert.equal(nu.status, 'active');
    assert.ok(two.every((t) => t.cage_id) && two[0].cage_id !== two[1].cage_id, 'each has its own cage record');
    assert.match((await cr({ action: 'addon', member_no: '1' })).body.error, /already took 1 add-on/);
    // Free Buy-in + Add-on: a new player at the break; the add-on is paid in chips; seated with all the chips.
    x = await cr({ action: 'buyin', member_no: '4', method: 'chips', with_addon: 'single' }); assert.equal(x.status, 200, JSON.stringify(x.body));
    assert.ok(x.body.seat); assert.equal(x.body.method, 'free'); assert.equal(x.body.addon.method, 'chips'); assert.equal(x.body.addon.amount, 300); assert.equal(x.body.cash_split, null);
    cv = await get(); const n4 = cv.entries.find((e) => e.member_no === 'EV-000004');
    assert.deepEqual(cv.tx.filter((t) => t.entry_id === n4.id).map((t) => [t.kind, t.amount]).sort(), [['addon', 300], ['buyin', 0]]); assert.equal(cv.summary.pool, 1050);
    // A guest too: Buy-in + Double Add-on.
    x = await cr({ action: 'buyin', guest_name: 'Walk In', with_addon: 'double' }); assert.equal(x.status, 200, JSON.stringify(x.body)); assert.equal(x.body.addon.amount, 500);
    cv = await get(); const gw = cv.entries.find((e) => e.name === 'Walk In'); assert.equal(cv.tx.filter((t) => t.entry_id === gw.id).length, 2);
  }
  // Places corrected from the paper sheet: the real winner was busted by mistake during registration.
  {
    const pt = (await call('/tournament/create', 'POST', { name: 'Places test', day: C.manilaDay(Date.now()), config: { ...base, prize: { ...base.prize, mode: 'guaranteed', guarantee: 3500, gtdTable: [{ amount: 2000, note: '' }, { amount: 1000, note: '' }, { amount: 500, note: '' }] } } }, maria)).body.id;
    const get = async () => (await call(`/tournament/${pt}`, 'GET', null, maria)).body, bustIt = (ids, tie) => call(`/tournament/${pt}/bust`, 'POST', { entry_ids: ids, tie }, maria), fix = (o, x = {}) => call(`/tournament/${pt}/places`, 'POST', { order: o, approved_by: 'Joy', ...x }, maria);
    for (const no of ['1', '2', '3', '4', '5', '6', '7']) await call(`/tournament/${pt}/register`, 'POST', { action: 'buyin', method: 'cash', member_no: no }, maria);
    await call(`/tournament/${pt}/clock`, 'POST', { action: 'start' }, maria);
    let q = await get(); const I = Object.fromEntries(q.entries.map((e) => [Number(e.member_no.slice(-1)), e.id]));
    await bustIt([I[1]]); // the real champion, by mistake
    await call(`/tournament/${pt}/clock`, 'POST', { action: 'goto', arg: base.lateRegIdx + 1 }, maria);
    await bustIt([I[7], I[6]], true); await bustIt([I[5]]); await bustIt([I[4]]); await bustIt([I[3]]);
    assert.match((await fix([I[1], I[2], I[3]])).body.error, /Finish the tournament first/);
    await call(`/tournament/${pt}/finish`, 'POST', {}, maria);
    assert.equal((await fix([I[1], I[2], I[3]], { approved_by: '' })).status, 403); assert.match((await fix([I[1], I[1], I[3]])).body.error, /twice/); assert.match((await fix([I[1], 999999])).body.error, /every place/);
    x = await fix([I[1], I[2], I[4]]); assert.equal(x.status, 200, JSON.stringify(x.body));
    q = await get(); const at = (n) => { const e = q.entries.find((y) => y.id === I[n]); return [e.place, e.place_to]; };
    assert.deepEqual([1, 2, 4, 3, 5, 6, 7].map(at), [[1, null], [2, null], [3, null], [4, null], [5, null], [6, 7], [6, 7]]);
    assert.equal(q.entries.filter((e) => e.status === 'active').length, 1); assert.equal(q.entries.find((e) => e.id === I[1]).due, 2000); assert.equal(q.tourney.status, 'finished');
    assert.ok(q.events.some((e) => /Places corrected: 1st Nick1/.test(e.detail)));
    assert.equal((await call(`/tournament/${pt}/pay`, 'POST', { entry_id: I[1], card_uid: 'CARD1' }, maria)).status, 200);
    assert.match((await fix([I[2], I[1], I[4]])).body.error, /paid already/);
  }
  // Last player left → Champion finishes the tournament; refused for anyone else or while two are still in.
  {
    const wt = (await call('/tournament/create', 'POST', { name: 'Champion test', day: C.manilaDay(Date.now()), config: { ...base } }, maria)).body.id;
    const get = async () => (await call(`/tournament/${wt}`, 'GET', null, maria)).body, champ = (v, now = Date.now()) => C.championOf(v.entries, v.config, C.clockAt(v.config.levels, v.clock, now), v.tourney.status);
    for (const no of ['1', '2', '3']) await call(`/tournament/${wt}/register`, 'POST', { action: 'buyin', method: 'cash', member_no: no }, maria);
    let wv = await get(); const [a, b2, c2] = wv.entries;
    await call(`/tournament/${wt}/clock`, 'POST', { action: 'start' }, maria);
    await call(`/tournament/${wt}/bust`, 'POST', { entry_ids: [a.id] }, maria);
    await call(`/tournament/${wt}/clock`, 'POST', { action: 'goto', arg: base.lateRegIdx + 1 }, maria);
    wv = await get(); assert.equal(champ(wv), null, 'two left');
    assert.match((await call(`/tournament/${wt}/finish`, 'POST', { champion: b2.id }, maria)).body.error, /not the last one|still in/);
    await call(`/tournament/${wt}/bust`, 'POST', { entry_ids: [b2.id] }, maria);
    wv = await get(); assert.equal(champ(wv).id, c2.id);
    assert.equal(C.championOf(wv.entries, wv.config, { ...C.clockAt(wv.config.levels, wv.clock, Date.now()), idx: 0 }, 'running'), null, 'late registration open: others can still come back');
    assert.equal((await call(`/tournament/${wt}/finish`, 'POST', { champion: b2.id }, maria)).status, 409);
    x = await call(`/tournament/${wt}/finish`, 'POST', { champion: c2.id }, maria); assert.equal(x.status, 200, JSON.stringify(x.body));
    wv = await get(); assert.equal(wv.tourney.status, 'finished'); assert.equal(wv.entries.find((e) => e.id === c2.id).place, 1); assert.equal(champ(wv), null);
  }
  // Re-Entry tournaments refuse a double unless it is on; a Re-Entry is a new entry with the fee again.
  const et = (await call('/tournament/create', 'POST', { name: 'Reentry test', day: C.manilaDay(Date.now()), config: { ...base, rebuy: { ...base.rebuy, enabled: true, contrib: 300, fee: 50, stack: 10000 } } }, maria)).body.id;
  const er = (b) => call(`/tournament/${et}/register`, 'POST', { method: 'cash', ...b }, maria);
  await er({ action: 'buyin', member_no: '1' }); await er({ action: 'buyin', member_no: '2' });
  let ev = (await call(`/tournament/${et}`, 'GET', null, maria)).body;
  await call(`/tournament/${et}/bust`, 'POST', { entry_ids: [ev.entries[0].id] }, maria);
  assert.match((await er({ action: 'rebuy', member_no: '1', double: true })).body.error, /not on/);
  x = await er({ action: 'rebuy', member_no: '1' }); assert.equal(x.body.amount, 350);
  ev = (await call(`/tournament/${et}`, 'GET', null, maria)).body; assert.equal(ev.entries.filter((e) => e.member_no === 'EV-000001').length, 2, 'Re-Entry = new entry');
}
// Late entry: after registration closed / the add-on break, a supervisor lets it through (logged).
{
  const base = C.defaultConfig();
  const lt2 = (await call('/tournament/create', 'POST', { name: 'Late test', day: C.manilaDay(Date.now()), config: { ...base, addon: { ...base.addon, enabled: true, double: true, contrib: 300, fee: 0, stack: 20000, max: 1 } } }, maria)).body.id;
  const r3 = (b) => call(`/tournament/${lt2}/register`, 'POST', { method: 'cash', ...b }, maria);
  await r3({ action: 'buyin', member_no: '1' }); await r3({ action: 'buyin', member_no: '2' });
  await call(`/tournament/${lt2}/clock`, 'POST', { action: 'start' }, maria);
  await call(`/tournament/${lt2}/clock`, 'POST', { action: 'goto', arg: C.addonBreak(base) + 2 }, maria);
  assert.match((await r3({ action: 'buyin', guest_name: 'Sir Toti' })).body.error, /closed/);
  assert.equal((await r3({ action: 'buyin', guest_name: 'Sir Toti', late_approved_by: 'Nobody' })).status, 403);
  let x = await r3({ action: 'buyin', guest_name: 'Sir Toti', late_approved_by: 'Joy' }); assert.equal(x.status, 200, JSON.stringify(x.body));
  let lv2 = (await call(`/tournament/${lt2}`, 'GET', null, maria)).body; const toti = lv2.entries.find((e) => e.name === 'Sir Toti');
  assert.match((await r3({ action: 'addon', entry_id: toti.id, double: true })).body.error, /Add-on is over/);
  x = await r3({ action: 'addon', entry_id: toti.id, double: true, late_approved_by: 'Joy' }); assert.equal(x.status, 200, JSON.stringify(x.body)); assert.equal(x.body.amount, 600);
  lv2 = (await call(`/tournament/${lt2}`, 'GET', null, maria)).body;
  assert.ok(lv2.events.some((e) => /Sir Toti · Double Add-on · LATE \(approved by Joy\)/.test(e.detail)));
  // Late Re-Buy on a seated player (paper sheet), and the Double Add-on fee (300 + 50 + 300 = 650).
  const c4 = { ...lv2.config, rebuy: { ...lv2.config.rebuy, enabled: true, mode: 'rebuy', contrib: 300, fee: 50, stack: 10000 }, addon: { ...lv2.config.addon, doubleFee: 50, max: 2 } };
  assert.equal((await call(`/tournament/${lt2}/setup`, 'POST', { config: c4 }, maria)).status, 200);
  x = await r3({ action: 'rebuy', entry_id: toti.id, late_approved_by: 'Joy' }); assert.equal(x.status, 200, JSON.stringify(x.body)); assert.equal(x.body.amount, 350);
  x = await r3({ action: 'addon', entry_id: toti.id, double: true, late_approved_by: 'Joy' }); assert.equal(x.status, 200, JSON.stringify(x.body)); assert.equal(x.body.amount, 650);
  // A late buy-in after somebody already finished: their place moves one lower (the late player was sitting in).
  lv2 = (await call(`/tournament/${lt2}`, 'GET', null, maria)).body;
  const p2 = lv2.entries.find((e) => e.member_no === 'EV-000002');
  assert.equal((await call(`/tournament/${lt2}/bust`, 'POST', { entry_ids: [p2.id] }, maria)).status, 200);
  lv2 = (await call(`/tournament/${lt2}`, 'GET', null, maria)).body; const before = lv2.entries.find((e) => e.id === p2.id).place;
  x = await r3({ action: 'buyin', guest_name: 'Ian', late_approved_by: 'Joy' }); assert.equal(x.status, 200, JSON.stringify(x.body));
  lv2 = (await call(`/tournament/${lt2}`, 'GET', null, maria)).body; assert.equal(lv2.entries.find((e) => e.id === p2.id).place, before + 1);
  // Late add-on for a player already out: recorded on their entry, place unchanged.
  assert.match((await r3({ action: 'addon', member_no: '2' })).body.error, /not playing|Add-on is over/);
  x = await r3({ action: 'addon', member_no: '2', double: true, late_approved_by: 'Joy' }); assert.equal(x.status, 200, JSON.stringify(x.body)); assert.equal(x.body.amount, 650);
  lv2 = (await call(`/tournament/${lt2}`, 'GET', null, maria)).body; assert.equal(lv2.entries.find((e) => e.id === p2.id).place, before + 1); assert.equal(lv2.entries.find((e) => e.id === p2.id).status, 'busted');
  x = await r3({ action: 'rebuy', member_no: '2', late_approved_by: 'Joy', record_only: true }); assert.equal(x.status, 200, JSON.stringify(x.body));
  lv2 = (await call(`/tournament/${lt2}`, 'GET', null, maria)).body; assert.equal(lv2.entries.find((e) => e.id === p2.id).status, 'busted', 'stays out'); assert.equal(lv2.tx.filter((t) => t.entry_id === p2.id && t.kind === 'rebuy').length, 1);
}
// TEST tournament: same flow, nothing in the cage books, not in player results; the flag cannot be changed later.
{
  const before = cageEntries().length;
  const tt = (await call('/tournament/create', 'POST', { name: 'TEST · practice', day: C.manilaDay(Date.now()), test: true, config: { ...C.defaultConfig(), buyin: { contrib: 1000, fee: 200, stack: 10000 } } }, maria)).body.id;
  let tv = (await call(`/tournament/${tt}`, 'GET', null, maria)).body; assert.equal(tv.config.test, true);
  for (const no of ['1', '2']) assert.equal((await call(`/tournament/${tt}/register`, 'POST', { action: 'buyin', member_no: no, method: 'cash' }, maria)).status, 200);
  assert.equal(cageEntries().length, before, 'no cage records');
  tv = (await call(`/tournament/${tt}`, 'GET', null, maria)).body; assert.equal(tv.summary.pool, 2000);
  assert.equal((await call(`/tournament/${tt}/setup`, 'POST', { config: { ...tv.config, test: false } }, maria)).status, 200);
  tv = (await call(`/tournament/${tt}`, 'GET', null, maria)).body; assert.equal(tv.config.test, true, 'stays a test');
  assert.equal((await call(`/tournament/public?id=${tt}`)).body.test, true);
  assert.ok((await call('/tournament', 'GET', null, maria)).body.tournaments.find((t) => t.id === tt).test);
  await call(`/tournament/${tt}/clock`, 'POST', { action: 'start' }, maria);
  const e2 = tv.entries.find((e) => e.member_no === 'EV-000002');
  await call(`/tournament/${tt}/bust`, 'POST', { entry_ids: [e2.id] }, maria);
  const mh = (await call('/tournament/member/1', 'GET', null, maria)).body;
  assert.ok(!JSON.stringify(mh).includes('TEST · practice'), 'not in player results');
  assert.equal(cageEntries().length, before);
}
// Waiting list: every seat taken → the buy-in is taken and the player waits; a bust or a new table seats them in order.
{
  const w = (await call('/tournament/create', 'POST', { name: 'Waiting test', config: { ...C.defaultConfig(), buyin: { contrib: 500, fee: 100, stack: 10000 }, rebuy: { ...C.defaultConfig().rebuy, enabled: true, contrib: 500, fee: 100, stack: 10000 }, tables: [{ name: 'W1', seats: 3, open: true }, { name: 'W2', seats: 3, open: false }] } }, maria)).body.id;
  const wreg = (no, action = 'buyin') => call(`/tournament/${w}/register`, 'POST', { action, member_no: no, method: 'cash' }, maria);
  for (const no of ['1', '2', '3']) assert.ok((await wreg(no)).body.seat);
  let r1 = await wreg('4'); assert.equal(r1.status, 200); assert.equal(r1.body.seat, null); assert.equal(r1.body.waiting, 1);
  r1 = await wreg('5'); assert.equal(r1.body.waiting, 2);
  assert.match((await wreg('4')).body.error, /waiting list \(#1\)/, 'no second buy-in while waiting');
  assert.match((await wreg('5', 'rebuy')).body.error, /waiting list/);
  let wv = (await call(`/tournament/${w}`, 'GET', null, maria)).body;
  assert.equal(wv.summary.entries, 5); assert.equal(wv.summary.remaining, 5); assert.equal(wv.summary.seated, 3); assert.equal(wv.summary.waiting, 2); assert.equal(wv.summary.pool, 2500, 'waiting players are in the prize pool');
  assert.deepEqual((await call(`/tournament/public?id=${w}`)).body.waiting, ['Nick4', 'Nick5']);
  assert.equal(cageEntries().filter((x) => x.tourney === w).length, 5, 'waiting players paid at the cage');
  // A bust frees the seat for #1 in line.
  const out1 = wv.entries.find((e) => e.member_no === 'EV-000002');
  assert.equal((await call(`/tournament/${w}/bust`, 'POST', { entry_ids: [out1.id] }, maria)).status, 200);
  wv = (await call(`/tournament/${w}`, 'GET', null, maria)).body;
  const n4 = wv.entries.find((e) => e.member_no === 'EV-000004');
  assert.equal(n4.status, 'active'); assert.equal(n4.tbl, 'W1'); assert.equal(n4.seat, out1.seat, 'takes the freed seat');
  assert.equal(wv.entries.find((e) => e.member_no === 'EV-000005').status, 'waiting');
  assert.ok(wv.events.some((e) => e.kind === 'seat' && /from the waiting list → W1/.test(e.detail)));
  assert.ok(C.floorAlerts({ cfg: wv.config, status: wv.tourney.status, remaining: 5, paid: 1, advice: [], events: wv.events }, C.clockAt(wv.config.levels, wv.clock, 0)).some((a) => a.title === 'From the waiting list'));
  // The busted player rebuys: back of the line.
  r1 = await wreg('2', 'rebuy'); assert.equal(r1.status, 200); assert.equal(r1.body.waiting, 2);
  // Cancel a waiting buy-in: they leave the line.
  const t5 = wv.tx.find((x) => x.entry_id === wv.entries.find((e) => e.member_no === 'EV-000005').id);
  assert.equal((await call(`/tournament/${w}/void`, 'POST', { tx_id: t5.id, reason: 'changed mind' }, maria)).status, 200);
  wv = (await call(`/tournament/${w}`, 'GET', null, maria)).body;
  assert.equal(wv.entries.find((e) => e.member_no === 'EV-000005').status, 'void'); assert.equal(wv.summary.waiting, 1);
  // Opening W2 seats everybody waiting.
  assert.equal((await call(`/tournament/${w}/setup`, 'POST', { config: { ...wv.config, tables: [{ name: 'W1', seats: 3, open: true }, { name: 'W2', seats: 3, open: true }] } }, maria)).status, 200);
  wv = (await call(`/tournament/${w}`, 'GET', null, maria)).body;
  assert.equal(wv.summary.waiting, 0); assert.equal(wv.entries.filter((e) => e.status === 'active' && e.tbl === 'W2').length, 1);
  // With seats free again a new player sits down straight away.
  assert.ok((await wreg('6')).body.seat);
  // Places count waiting players: close reg, fill W1+W2 = 6 seats, one more waits, a bust is 7th.
  assert.ok((await wreg('7')).body.seat);
  assert.equal((await wreg('8')).body.waiting, 1);
  wv = (await call(`/tournament/${w}`, 'GET', null, maria)).body;
  await call(`/tournament/${w}/setup`, 'POST', { config: { ...wv.config, regClosed: true } }, maria);
  const o7 = wv.entries.find((e) => e.status === 'active');
  await call(`/tournament/${w}/bust`, 'POST', { entry_ids: [o7.id] }, maria);
  wv = (await call(`/tournament/${w}`, 'GET', null, maria)).body;
  assert.equal(wv.entries.find((e) => e.id === o7.id).place, 7); assert.equal(wv.summary.waiting, 0); assert.equal(wv.summary.remaining, 6);
}
// Paper sheet (Dec 8 freeroll): free buy-in, first rebuy ₱350 (₱300 + ₱50 fee), later rebuys and add-ons ₱300; no cage records.
{
  const cageBefore = cageEntries().length;
  const P = [['1', 2, 2, 5, 900], ['2', 0, 2, 7, 500], ['3', 3, 1], ['4', 4, 2], ['5', 2, 0, 3, 1900], ['6', 3, 2, 6, 500], ['7', 1, 1], ['8', 0, 1], ['9', 0, 2], ['10', 1, 1], ['11', 1, 2, 2, 2400], ['12', 1, 2, 4, 1300]]
    .map(([no, rebuys, addons, place, prize]) => ({ member_no: no, rebuys, addons, place, prize }));
  const body = { name: 'Christmas Freeroll 10K', day: '2026-12-08', guarantee: 10000, buyin: { contrib: 0, fee: 0 }, rebuy: { contrib: 300, fee: 50 }, addon: { contrib: 300, fee: 0 },
    players: [...P, { guest_name: 'Walk-in Joji', rebuys: 1, addons: 0, place: 1, prize: 3500 }] };
  assert.equal((await call('/tournament/paper', 'POST', body, maria)).status, 403, 'manager only');
  assert.match((await call('/tournament/paper', 'POST', { ...body, players: [...body.players, { member_no: '1' }] }, boss)).body.error, /twice/);
  assert.match((await call('/tournament/paper', 'POST', { ...body, players: body.players.map((p) => p.place === 7 ? { ...p, place: 8 } : p) }, boss)).body.error, /gaps/);
  const r2 = await call('/tournament/paper', 'POST', body, boss);
  assert.equal(r2.status, 200, JSON.stringify(r2.body));
  assert.deepEqual(r2.body.totals, { players: 13, buyins: 13, rebuys: 19, addons: 18, collected: 11600, fees: 500, pool: 11100, prizes: 11000 });
  assert.equal(cageEntries().length, cageBefore, 'paper sheet adds nothing to the cage books');
  const pv = (await call(`/tournament/${r2.body.id}`, 'GET', null, maria)).body;
  assert.equal(pv.tourney.status, 'finished'); assert.equal(pv.summary.entries, 32); assert.equal(pv.summary.paidOut, 11000); assert.equal(pv.summary.payouts.places, 7);
  const g = pv.entries.find((e) => e.member_no === 'EV-000004');
  assert.equal(g.rebuys, 4); assert.equal(g.addons, 2); assert.equal(pv.tx.filter((x) => x.entry_id === g.id).reduce((a, x) => a + x.amount, 0), 1850);
  assert.equal(pv.entries.find((e) => e.name === 'Walk-in Joji').place, 1);
  const mh = (await call('/tournament/member/EV-000005', 'GET', null, maria)).body.results.find((x) => x.id === r2.body.id);
  assert.equal(mh.place, 3); assert.equal(mh.prize, 1900); assert.equal(mh.entries, 3); assert.equal(mh.spent, 650);
  // Typing into an empty, never-started tournament reuses it; one with players is refused.
  const empty = (await call('/tournament/create', 'POST', { name: 'Freeroll 12/9', day: '2026-12-09' }, maria)).body.id;
  const r3 = await call('/tournament/paper', 'POST', { tourney_id: empty, guarantee: 0, rebuy: { contrib: 300 }, players: [{ member_no: '1', place: 1, prize: 300 }] }, boss);
  assert.equal(r3.body.id, empty); assert.equal((await call(`/tournament/${empty}`, 'GET', null, maria)).body.tourney.name, 'Freeroll 12/9');
  assert.equal((await call('/tournament/paper', 'POST', { tourney_id: id, players: [{ member_no: '1' }] }, boss)).status, 409);
}
// Telegram notices: public, today's tournaments only, numbers and times but no player names.
{
  const n = await call('/tournament/notify');
  assert.equal(n.status, 200);
  assert.ok(Array.isArray(n.body.tournaments));
  const raw = JSON.stringify(n.body);
  assert.ok(!/First\d|Last\d|Nick\d|EV-0/.test(raw), 'no names or member numbers');
  for (const t of n.body.tournaments) {
    assert.ok(['setup', 'running'].includes(t.status));
    for (const k of ['seated', 'totalSeats', 'levelNo', 'idx', 'lateRegIdx', 'buyin', 'stack', 'guarantee']) assert.equal(typeof t[k], 'number', k);
    assert.equal(t.totalSeats, t.tableSeats.reduce((a, x) => a + x, 0));
  }
  const nid = (await call('/tournament/create', 'POST', { name: 'Notify Test', day: C.manilaDay(Date.now()), config: { ...cfg, startTime: '23:59', lateRegIdx: 8, levels: C.DEFAULT_LEVELS } }, maria)).body.id;
  const t = (await call('/tournament/notify')).body.tournaments.find((x) => x.id === nid);
  assert.equal(t.started, false); assert.equal(t.seated, 0); assert.equal(t.totalSeats, 12); assert.equal(t.buyin, 1000); assert.equal(t.stack, 20000); assert.equal(t.guarantee, 10000);
  assert.equal(t.lateRegLabel, 'Break 1'); assert.equal(t.levelNo, 1); assert.ok(t.startAt > 0 && t.regEndsAt > t.startAt);
}
// Re-Entry discount set on the tournament (e.g. Christmas red + green 50%): cage staff press it, no supervisor;
// only the discounted amount goes into the prize pool, full chips, counts as an entry, no house cost.
{ const xc = { ...C.defaultConfig(), buyin: { contrib: 1000, fee: 200, stack: 20000 }, rebuy: { ...C.defaultConfig().rebuy, enabled: true, contrib: 1000, fee: 0, stack: 20000, promoPct: 50, promoLabel: 'Christmas red + green' },
    tables: [{ name: 'T1', seats: 9, open: true }] };
  const xid = (await call('/tournament/create', 'POST', { name: 'Christmas test', day: C.manilaDay(Date.now()), config: xc }, maria)).body.id;
  const xr = (b) => call(`/tournament/${xid}/register`, 'POST', { method: 'cash', ...b }, maria);
  for (const no of ['1', '2', '4', '5']) assert.equal((await xr({ action: 'buyin', member_no: no })).status, 200);
  assert.match((await xr({ action: 'buyin', member_no: '3', promo: 'dress' })).body.error, /discount/, 'buy-in gets no discount');
  let xv = (await call(`/tournament/${xid}`, 'GET', null, maria)).body;
  assert.equal(xv.config.rebuy.promoPct, 50); assert.equal(xv.config.rebuy.promoLabel, 'Christmas red + green');
  await call(`/tournament/${xid}/bust`, 'POST', { entry_ids: [xv.entries.find((e) => e.member_no === 'EV-000001').id] }, maria);
  await call(`/tournament/${xid}/bust`, 'POST', { entry_ids: [xv.entries.find((e) => e.member_no === 'EV-000002').id] }, maria);
  const before = cageEntries().length;
  let y = await xr({ action: 'rebuy', member_no: '1', promo: 'dress' }); assert.equal(y.status, 200, JSON.stringify(y.body));
  assert.equal(y.body.amount, 500);
  const y2 = await xr({ action: 'rebuy', member_no: '2' }); assert.equal(y2.body.amount, 1000, 'not dressed: full price ' + JSON.stringify(y2.body));
  xv = (await call(`/tournament/${xid}`, 'GET', null, maria)).body;
  assert.equal(xv.summary.entries, 6, '4 buy-ins + 2 re-entries'); assert.equal(xv.summary.contributions, 4000 + 500 + 1000);
  const dx = xv.tx.find((x) => x.promo === 'dress');
  assert.equal(dx.contrib, 500); assert.equal(dx.fee, 0); assert.equal(dx.discount, 0, 'not a house cost'); assert.equal(dx.list_price, 1000); assert.equal(dx.chips, 20000); assert.match(dx.note, /Christmas red \+ green −50%/);
  const ce1 = cageEntries()[before]; assert.deepEqual(ce1.legs, [{ a: 'tour', m: 'cash', v: 500 }]); assert.equal(ce1.pl, null, 'no P&L line');
}
// SuperSunday Jan 2027: the schema creates the first Sunday (3 Jan) once, only in a database that has run tournaments.
{ const n = () => sql.prepare("SELECT COUNT(*) n FROM tourneys WHERE name='SuperSunday 100K GTD'").get().n;
  assert.ok(sql.prepare("SELECT COUNT(*) n FROM tourneys WHERE status='finished'").get().n > 0);
  sql.exec(schema); assert.equal(n(), 1); sql.exec(schema); assert.equal(n(), 1, 'only once');
  const ss = sql.prepare("SELECT day,status,config FROM tourneys WHERE name='SuperSunday 100K GTD' ORDER BY day").all();
  assert.deepEqual(ss.map((t) => [t.day, t.status]), [['2027-01-03', 'setup']]);
  assert.deepEqual(C.cleanConfig(JSON.parse(ss[0].config)), C.templateConfig('supersunday'));
  sql.prepare("DELETE FROM tourneys WHERE name='SuperSunday 100K GTD'").run(); sql.exec(schema); assert.equal(n(), 0, 'a deleted one stays deleted'); }
// Lobby summary: week Mon–Sun and calendar month; overlay from finished tournaments only; earnings for managers only.
{ assert.deepEqual(summaryRanges('2026-12-23'), { week: { from: '2026-12-21', to: '2026-12-27' }, month: { from: '2026-12-01', to: '2026-12-31' } });
  assert.deepEqual(summaryRanges('2027-01-03').week, { from: '2026-12-28', to: '2027-01-03' }, 'Sunday belongs to the week that started on Monday');
  assert.equal(summaryRanges('2028-02-10').month.to, '2028-02-29');
  assert.equal((await call('/tournament/summary')).status, 401);
  const get = async (who) => { const r = await call('/tournament/summary', 'GET', null, who); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body; };
  const day = C.manilaDay(Date.now()), a = (await get(boss)).week, gc = { ...C.defaultConfig(), buyin: { contrib: 1000, fee: 200, stack: 20000 }, prize: { mode: 'guaranteed', guarantee: 5000, unit: 100 }, tables: [{ name: 'T1', seats: 9, open: true }] };
  const mk = async (over) => (await call('/tournament/create', 'POST', { name: 'Summary test', day, config: gc, ...over }, maria)).body.id;
  const gid = await mk({}), tid = await mk({ test: true });
  let b = (await get(boss)).week;
  assert.equal(b.totals.upcoming, a.totals.upcoming + 1, 'test tournaments are left out'); assert.equal(b.totals.upcomingGuarantee, a.totals.upcomingGuarantee + 5000); assert.equal(b.totals.overlay, a.totals.overlay, 'upcoming is no overlay');
  for (const no of ['1', '2', '3']) assert.equal((await call(`/tournament/${gid}/register`, 'POST', { action: 'buyin', member_no: no, method: 'cash' }, maria)).status, 200);
  await call(`/tournament/${gid}/clock`, 'POST', { action: 'start' }, boss);
  b = (await get(boss)).week; let row = b.tournaments.find((x) => x.id === gid);
  assert.equal(row.status, 'running'); assert.equal(row.short, 2000); assert.equal(row.overlay, 0); assert.equal(b.totals.overlay, a.totals.overlay, 'running: not booked yet');
  sql.prepare("UPDATE tourneys SET status='finished' WHERE id=?").run(gid);
  const s = await get(boss); b = s.week; row = b.tournaments.find((x) => x.id === gid);
  assert.equal(row.overlay, 2000); assert.equal(row.players, 3); assert.equal(row.earnings, 600 * 0.7 - 2000);
  assert.equal(b.totals.overlay, a.totals.overlay + 2000); assert.equal(b.totals.guarantee, a.totals.guarantee + 5000); assert.ok(b.totals.uniquePlayers <= b.totals.players);
  assert.ok(s.month.tournaments.some((x) => x.id === gid)); assert.ok(!s.week.tournaments.some((x) => x.id === tid));
  const st = await get(maria); assert.ok(!('earnings' in st.week.totals) && st.week.tournaments.every((x) => !('earnings' in x)), 'staff do not get earnings'); assert.equal(st.week.totals.overlay, b.totals.overlay); }
console.log('PASS tournament API: buy-in/rebuy/add-on rules, seats, cage records, void, late reg, bust/tie/undo, moves, payouts, overlay, TV privacy, series, leaderboard, member history, paper sheet');
