import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import worker from './worker.mjs';
import { staffSql } from './create-staff.mjs';
import * as C from '../tournament/core.js';
import { normSerial, useProblem, cageDay, newSerials } from './tickets.mjs';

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
sql.exec(await staffSql(['Boss:boss-pass', 'Mgr:mgr-pass:admin', 'Maria:maria-pass:staff', 'Sen:sen-pass:senior']));
const tok = async (u, p) => (await call('/login', 'POST', { username: u, password: p })).body.token;
const boss = await tok('Boss', 'boss-pass'), mgr = await tok('Mgr', 'mgr-pass'), maria = await tok('Maria', 'maria-pass'), sen = await tok('Sen', 'sen-pass');
const ins = sql.prepare("INSERT INTO members(member_no,surname,family_name,nickname,nationality,status,created_at,updated_at) VALUES(?,?,?,?,?,?,0,0)");
for (let i = 1; i <= 8; i++) ins.run('EV-' + String(i).padStart(6, '0'), 'First' + i, 'Last' + i, 'Nick' + i, 'Taiwan', 'active');
for (let i = 1; i <= 8; i++) sql.prepare('INSERT INTO member_cards(uid,member_id,active,linked_at) VALUES(?,?,1,0)').run('CARD' + i, sql.prepare('SELECT id FROM members WHERE member_no=?').get('EV-' + String(i).padStart(6, '0')).id);
const cage = () => sql.prepare("SELECT id, data FROM cage_docs WHERE coll='entries' ORDER BY rev").all().map((r) => ({ id: r.id, ...JSON.parse(r.data) }));
const row = (serial) => sql.prepare('SELECT * FROM tickets WHERE serial=?').get(serial);
const now = Math.floor(Date.now() / 1000), today = cageDay(now);

// Serial format: typed in any way, read the same.
assert.equal(normSerial('26-12-001-a'), '26-12-001-A'); assert.equal(normSerial(' 26 12 006 c '), '26-12-006-C'); assert.equal(normSerial('2612001A'), '26-12-001-A'); assert.equal(normSerial('27-01-1000-K'), '27-01-1000-K');
assert.equal(normSerial('26-13-001-A'), '', 'no month 13'); assert.equal(normSerial('26-12-001'), '', 'the letter is needed');
assert.equal(normSerial('26-00042'), ''); assert.equal(normSerial(''), '');
const base = { serial: '26-12-001-A', status: 'issued', value: 1200, valid_to: '2027-01-31', only_for: '' };
assert.equal(useProblem(base, { price: 1200, tname: 'Fun Friday', day: '2026-12-20' }), '');
assert.match(useProblem(base, { price: 1500, tname: 'X', day: '2026-12-20' }), /worth ₱1,200; this costs ₱1,500/);
assert.match(useProblem({ ...base, only_for: 'SuperSunday' }, { price: 1000, tname: 'Fun Friday', day: '2026-12-20' }), /only for "SuperSunday"/);
assert.equal(useProblem({ ...base, only_for: 'supersunday' }, { price: 1000, tname: 'SuperSunday ₱100K GTD', day: '2026-12-20' }), '');
assert.match(useProblem(base, { price: 1000, tname: 'X', day: '2027-02-01' }), /expired/);
assert.match(useProblem({ ...base, status: 'used', used_where: 'Fun Friday' }, { price: 1000, tname: 'X', day: '2026-12-20' }), /already used \(Fun Friday\)/);
assert.match(useProblem(null, { price: 1000 }), /No ticket/);

// Sign-in needed; senior is read only.
assert.equal((await call('/tickets')).status, 401);
assert.equal((await call('/tickets/issue', 'POST', { reason: 'presale', value: 1200 }, sen)).status, 403);

// Free ticket: needs a member and a supervisor; the cost goes into that member's Rewards.
let r = await call('/tickets/issue', 'POST', { reason: 'compensation', value: 1200 }, maria);
assert.match(r.body.error, /member/);
r = await call('/tickets/issue', 'POST', { reason: 'compensation', value: 1200, member_no: '1' }, maria);
assert.equal(r.status, 403);
r = await call('/tickets/issue', 'POST', { reason: 'compensation', value: 1200, member_no: '1', approved_by: 'cey', note: 'table broke' }, maria);
assert.equal(r.status, 200, JSON.stringify(r.body));
const comp = r.body.tickets[0].serial;
assert.match(comp, new RegExp(`^${today.slice(2, 7)}-001-[ACDEFGHJKMNPQRTUVWXY]$`), 'YY-MM-001-letter');
assert.equal(r.body.tickets[0].valid_to > today, true, 'valid 90 days by default');
let t = row(comp);
assert.equal(t.approved_by, 'Cey'); assert.equal(t.reason, 'compensation');
const rw = sql.prepare('SELECT * FROM rewards WHERE id=?').get(t.reward_id);
assert.equal(rw.type, 'tournament_ticket'); assert.equal(rw.amount, 1200); assert.ok(rw.approved_at, 'counted as a cost at once'); assert.match(rw.detail, new RegExp(comp));
assert.equal(r.status, 200);
// Several at once, numbered one after the other.
r = await call('/tickets/issue', 'POST', { reason: 'marketing', value: 600, qty: 3, member_no: '2', approved_by: 'Joy', only_for: 'Fun Friday' }, maria);
assert.deepEqual(r.body.tickets.map((x) => x.serial.slice(6, 9)), ['002', '003', '004']);
const [mk1, mk2, mk3] = r.body.tickets.map((x) => x.serial);

// Presale: cash into the cash float, not income; no member or supervisor needed.
const cf0 = cage().length;
r = await call('/tickets/issue', 'POST', { reason: 'presale', value: 1200, holder: 'Walk-in Ken' }, maria);
assert.equal(r.status, 200, JSON.stringify(r.body));
const pre = r.body.tickets[0].serial;
const sale = cage().slice(cf0)[0];
assert.equal(sale.type, 'ticket_sale'); assert.deepEqual(sale.legs, [{ a: 'cf', m: 'cash', v: 1200 }]); assert.equal(sale.pl, null); assert.match(sale.summary, new RegExp(pre));
assert.equal(row(pre).paid_amount, 1200); assert.equal(row(pre).reward_id, null);
r = await call('/tickets/issue', 'POST', { reason: 'presale', value: 1200, member_no: '3' }, maria);
const pre2 = r.body.tickets[0].serial;
assert.equal((await call('/tickets/issue', 'POST', { reason: 'prize', value: 1200, member_no: '3', approved_by: 'Joy' }, maria)).status, 400, 'prize tickets come from the tournament');

// List and look-up.
r = await call('/tickets?status=open', 'GET', null, maria);
assert.equal(r.body.outstanding.count, 6); assert.equal(r.body.outstanding.value, 1200 + 3 * 600 + 2400); assert.equal(r.body.outstanding.presale_cash, 2400);
r = await call('/tickets/' + pre.toLowerCase(), 'GET', null, maria);
assert.equal(r.body.ticket.serial, pre); assert.equal(r.body.ticket.member_name, 'Walk-in Ken'); assert.ok(r.body.log.some((l) => l.action === 'ticket.issue'));
assert.equal((await call('/tickets/26-12-999-Z', 'GET', null, maria)).status, 404);

// Use at a tournament (1000 + 200): free ticket books nothing; presale books its fee at 70%; both move the pool part.
r = await call('/tournament/create', 'POST', { name: 'Fun Friday 600', config: { ...C.defaultConfig(), buyin: { contrib: 1000, fee: 200, stack: 10000 }, rebuy: { enabled: true, contrib: 1000, fee: 200, stack: 10000 }, addon: { enabled: true, contrib: 600, fee: 0, stack: 10000, max: 1 } } }, maria);
const tid = r.body.id, reg = (b) => call(`/tournament/${tid}/register`, 'POST', b, maria);
r = await reg({ action: 'buyin', member_no: '2', method: 'ticket', ticket_serial: mk1 });
assert.equal(r.status, 409); assert.match(r.body.error, /worth ₱600; this costs ₱1,200/);
r = await reg({ action: 'buyin', member_no: '1', method: 'ticket', ticket_serial: comp });
assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(r.body.ticket.serial, comp);
let e = cage().pop();
assert.deepEqual(e.legs, [{ a: 'cf', m: 'cash', v: -1000 }, { a: 'tour', m: 'cash', v: 1000 }]); assert.equal(e.pl, null);
t = row(comp); assert.equal(t.status, 'used'); assert.equal(t.used_tourney_id, tid); assert.match(t.used_kind, /Buy-in/);
assert.equal(sql.prepare('SELECT note FROM tourney_tx WHERE id=?').get(t.used_tx_id).note, 'Ticket ' + comp, 'linked to the buy-in record');
r = await reg({ action: 'buyin', member_no: '4', method: 'ticket', ticket_serial: comp });
assert.equal(r.status, 409); assert.match(r.body.error, /already used \(Fun Friday 600, Buy-in/);
// Bearer ticket: Ken's presale ticket, used by member 4.
r = await reg({ action: 'buyin', member_no: '4', method: 'ticket', ticket_serial: pre });
assert.equal(r.status, 200, JSON.stringify(r.body));
e = cage().pop();
assert.deepEqual(e.pl, { cat: 'Tournament fees (70%)', v: 140 }, 'presale: the 200 fee is registration fee income at 70%');
assert.equal(row(pre).used_member_id, sql.prepare("SELECT id FROM members WHERE member_no='EV-000004'").get().id);
// The Add-on (600) paid with a 1,200 presale ticket: the other 600 is kept by the house.
await reg({ action: 'buyin', member_no: '3' });
await call(`/tournament/${tid}/clock`, 'POST', { action: 'start' }, maria); await call(`/tournament/${tid}/clock`, 'POST', { action: 'goto', arg: C.addonBreak(C.defaultConfig()) }, maria);
r = await reg({ action: 'addon', member_no: '3', method: 'ticket', ticket_serial: pre2 });
assert.equal(r.status, 200, JSON.stringify(r.body));
e = cage().pop();
assert.deepEqual(e.pl, { cat: 'Tournament tickets not fully used (kept)', v: 600 });
// Only for "Fun Friday" tournaments: fine here.
assert.equal((await reg({ action: 'addon', member_no: '1', method: 'ticket', ticket_serial: mk2 })).status, 200);
let v = (await call(`/tournament/${tid}`, 'GET', null, maria)).body;
assert.equal(v.summary.contributions, 1000 * 3 + 600 * 2, 'the prize pool is full with tickets');
r = await call('/tournament/month?m=' + v.tourney.day.slice(0, 7), 'GET', null, boss);
const mr = r.body.tournaments.find((x) => x.id === tid);
assert.equal(mr.regFee, 200 + 200, 'cash buy-in fee + presale ticket fee (PAGCOR / CDC apply)'); assert.equal(mr.tickets, 4); assert.equal(mr.pagcor, 100);

{ // Payout table: entries by free ticket are marked (no cash received); presale tickets were paid by the guest and are not.
  sql.prepare("UPDATE tourneys SET status='finished' WHERE id=?").run(tid);
  const p = (await call(`/tournament/payout-table?from=${v.tourney.day}&to=${v.tourney.day}`, 'GET', null, boss)).body.tournaments.find((x) => x.id === tid);
  assert.deepEqual(p.tickets, { buyins: 1, rebuys: 0, addons: 1 });
  sql.prepare('UPDATE tourneys SET status=? WHERE id=?').run(v.tourney.status, tid);
}

// Cancel a ticket buy-in: the ticket can be used again.
const tx = v.tx.find((x) => x.note === 'Ticket ' + mk2);
assert.equal((await call(`/tournament/${tid}/void`, 'POST', { tx_id: tx.id, reason: 'wrong player' }, maria)).status, 200);
assert.equal(row(mk2).status, 'issued'); assert.equal(row(mk2).used_tx_id, null);

// Cancel a ticket: supervisor + reason; the cost in Rewards goes too; a presale sold by mistake loses its cash record.
assert.equal((await call(`/tickets/${mk3}/void`, 'POST', { reason: 'x' }, maria)).status, 403);
assert.equal((await call(`/tickets/${mk3}/void`, 'POST', { reason: 'given twice', approved_by: 'Phoebe' }, maria)).status, 200);
assert.equal(row(mk3).status, 'void'); assert.equal(sql.prepare('SELECT voided FROM rewards WHERE id=?').get(row(mk3).reward_id).voided, 1);
assert.equal((await call(`/tickets/${comp}/void`, 'POST', { reason: 'x', approved_by: 'Joy' }, maria)).status, 409, 'used tickets cannot be cancelled');
r = await call('/tickets/issue', 'POST', { reason: 'presale', value: 500 }, maria);
const wrong = r.body.tickets[0].serial;
assert.equal((await call(`/tickets/${wrong}/void`, 'POST', { reason: 'typed 500 instead of 1,200' }, boss)).status, 200, 'the owner needs no supervisor');
assert.equal(cage().find((x) => x.id === row(wrong).cage_id).voided, true);

// Edit (manager): valid until / only for.
assert.equal((await call(`/tickets/${mk2}/edit`, 'POST', { valid_to: '2027-03-31' }, maria)).status, 403);
assert.equal((await call(`/tickets/${mk2}/edit`, 'POST', { valid_to: '2027-03-31', only_for: '' }, mgr)).status, 200);
assert.equal(row(mk2).valid_to, '2027-03-31'); assert.equal(row(mk2).only_for, '');

// Expired and never used: free ticket → its Rewards cost is taken back; presale → the house keeps the cash (income).
r = await call('/tickets/issue', 'POST', { reason: 'presale', value: 800 }, maria);
const old = r.body.tickets[0].serial;
sql.prepare("UPDATE tickets SET valid_to='2026-01-01' WHERE serial IN (?,?)").run(old, mk2);
r = await call('/tickets?status=expired', 'GET', null, maria);
assert.deepEqual(r.body.tickets.map((x) => x.serial).sort(), [mk2, old].sort());
assert.equal(sql.prepare('SELECT voided FROM rewards WHERE id=?').get(row(mk2).reward_id).voided, 1, 'not a cost');
const kept = cage().find((x) => x.type === 'ticket_expire');
assert.deepEqual(kept.pl, { cat: 'Tournament tickets expired (kept)', v: 800 }); assert.deepEqual(kept.legs, []);
assert.match((await reg({ action: 'addon', member_no: '1', method: 'ticket', ticket_serial: mk2 })).body.error, /expired/);
assert.equal((await call(`/tickets/${mk2}/edit`, 'POST', { valid_to: '2027-12-31' }, mgr)).status, 409, 'an expired ticket stays expired');

// Prize tickets: the place's ticket prize is issued to the winner when the prize is paid; cancelling the payment cancels it.
r = await call('/tournament/create', 'POST', { name: 'Ticket prize test', config: { ...C.defaultConfig(), buyin: { contrib: 1000, fee: 200, stack: 10000 }, rebuy: { enabled: false }, lateRegIdx: -1,
  prize: { ...C.defaultConfig().prize, tickets: [{ from: 1, to: 1, value: 1200, note: 'Christmas Gift Tournament ticket' }] } } }, maria);
const pt = r.body.id;
for (const no of ['5', '6', '7']) assert.equal((await call(`/tournament/${pt}/register`, 'POST', { action: 'buyin', member_no: no }, maria)).status, 200);
await call(`/tournament/${pt}/clock`, 'POST', { action: 'start' }, maria);
v = (await call(`/tournament/${pt}`, 'GET', null, maria)).body;
const [p5, p6, p7] = ['EV-000005', 'EV-000006', 'EV-000007'].map((n) => v.entries.find((x) => x.member_no === n));
await call(`/tournament/${pt}/bust`, 'POST', { entry_ids: [p7.id] }, maria);
await call(`/tournament/${pt}/bust`, 'POST', { entry_ids: [p6.id] }, maria);
v = (await call(`/tournament/${pt}`, 'GET', null, maria)).body;
assert.equal(v.entries.find((x) => x.id === p5.id).place, 1);
r = await call(`/tournament/${pt}/pay`, 'POST', { entry_id: p5.id, card_uid: 'CARD5' }, maria);
assert.equal(r.status, 200, JSON.stringify(r.body));
const prizeT = r.body.ticket.serial;
t = row(prizeT);
assert.equal(t.reason, 'prize'); assert.equal(t.value, 1200); assert.equal(t.tourney_id, pt); assert.match(t.source, /Ticket prize test .* 1st place/); assert.equal(t.note, 'Christmas Gift Tournament ticket');
assert.equal(sql.prepare('SELECT kind FROM tourney_tx WHERE id=?').get(t.prize_tx_id).kind, 'payout');
assert.equal(t.reward_id, null, 'no Rewards cost: it came out of the prize pool');
v = (await call(`/tournament/${pt}`, 'GET', null, maria)).body;
const payTx = v.tx.find((x) => x.kind === 'payout' && x.entry_id === p5.id);
assert.equal((await call(`/tournament/${pt}/void`, 'POST', { tx_id: payTx.id, reason: 'paid the wrong player' }, maria)).status, 200);
assert.equal(row(prizeT).status, 'void');
r = await call(`/tournament/${pt}/pay`, 'POST', { entry_id: p5.id, card_uid: 'CARD5' }, maria);
const prizeT2 = r.body.ticket.serial;
assert.notEqual(prizeT2, prizeT);
// A ticket for one tournament + a second ticket + an item for the same place: two serials, the first locked to that tournament and its day.
{
  const day = new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10);
  const target = (await call('/tournament/create', 'POST', { name: 'Gift Event', day, config: { ...C.defaultConfig(), buyin: { contrib: 1000, fee: 200, stack: 10000 } } }, maria)).body.id;
  assert.equal((await call('/tournament', 'GET', null, maria)).body.tournaments.find((x) => x.id === target).price, 1200);
  const id = (await call('/tournament/create', 'POST', { name: 'Free', config: { ...C.defaultConfig(), buyin: { contrib: 0, fee: 0, stack: 5000 }, lateRegIdx: -1,
    prize: { ...C.defaultConfig().prize, mode: 'guaranteed', guarantee: 9000, gtdTable: [{ amount: 0, note: '' }], tickets: [{ kind: 'ticket', tourney_id: target, from: 1, to: 1, value: 1200, note: 'Gift Event Ticket' }, { kind: 'ticket', from: 1, to: 1, value: 800, note: 'Any ticket' }, { kind: 'item', from: 1, to: 1, value: 7000, note: 'AirPods' }] } } }, maria)).body.id;
  for (const no of ['5', '6']) assert.equal((await call(`/tournament/${id}/register`, 'POST', { action: 'buyin', member_no: no }, maria)).status, 200);
  await call(`/tournament/${id}/clock`, 'POST', { action: 'start' }, maria);
  let w = (await call(`/tournament/${id}`, 'GET', null, maria)).body;
  await call(`/tournament/${id}/bust`, 'POST', { entry_ids: [w.entries.find((x) => x.member_no === 'EV-000006').id] }, maria);
  const win = w.entries.find((x) => x.member_no === 'EV-000005').id;
  const paid = await call(`/tournament/${id}/pay`, 'POST', { entry_id: win, card_uid: 'CARD5' }, maria);
  assert.equal(paid.status, 200, JSON.stringify(paid.body)); assert.equal(paid.body.tickets.length, 2, 'no ticket for the item');
  const [a, b] = paid.body.tickets.map((x) => row(x.serial));
  assert.equal(a.for_tourney_id, target); assert.equal(a.valid_to, day); assert.equal(b.for_tourney_id, null);
  w = (await call(`/tournament/${id}`, 'GET', null, maria)).body;
  const tx = w.tx.find((x) => x.kind === 'payout').id;
  assert.equal(a.prize_tx_id, tx); assert.equal(b.prize_tx_id, tx, 'both linked to the payment');
  assert.equal((await call(`/tournament/${id}/void`, 'POST', { tx_id: tx, reason: 'wrong player' }, maria)).status, 200);
  assert.equal(row(a.serial).status, 'void'); assert.equal(row(b.serial).status, 'void');
}
// Tickets handed out before the payout as presales: the serial becomes the prize ticket, the presale cash is cancelled.
{
  const day = new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10);
  const target = (await call('/tournament/create', 'POST', { name: 'Xmas', day, config: { ...C.defaultConfig(), buyin: { contrib: 1000, fee: 200, stack: 10000 } } }, maria)).body.id;
  const id = (await call('/tournament/create', 'POST', { name: 'Freeroll A', config: { ...C.defaultConfig(), buyin: { contrib: 0, fee: 0, stack: 5000 }, lateRegIdx: -1,
    prize: { ...C.defaultConfig().prize, mode: 'guaranteed', guarantee: 2400, gtdTable: [{ amount: 0, note: '' }, { amount: 0, note: '' }], tickets: [{ kind: 'ticket', tourney_id: target, from: 1, to: 2, value: 1200, note: 'Xmas Ticket' }] } } }, maria)).body.id;
  for (const no of ['5', '6', '7']) await call(`/tournament/${id}/register`, 'POST', { action: 'buyin', member_no: no }, maria);
  await call(`/tournament/${id}/clock`, 'POST', { action: 'start' }, maria);
  let w = (await call(`/tournament/${id}`, 'GET', null, maria)).body; const en = (n) => w.entries.find((x) => x.member_no === n).id;
  for (const n of ['EV-000007', 'EV-000006']) await call(`/tournament/${id}/bust`, 'POST', { entry_ids: [en(n)] }, maria);
  const sell = async (no, o = {}) => (await call('/tickets/issue', 'POST', { reason: 'presale', value: 1200, member_no: no, for_tourney_id: target, ...o }, maria)).body.tickets[0].serial;
  const s5 = await sell('5'), s7 = await sell('7'), wrong = await sell('5', { value: 900 });
  const cashOf = (ser) => JSON.parse(sql.prepare('SELECT data FROM cage_docs WHERE id=?').get(ser).data), c5 = row(s5).cage_id, c7 = row(s7).cage_id, count = sql.prepare('SELECT COUNT(*) n FROM tickets').get().n;
  assert.equal(cashOf(c5).voided, false);
  const payIt = (n, card, x) => call(`/tournament/${id}/pay`, 'POST', { entry_id: en(n), card_uid: card, ...x }, maria);
  assert.match((await payIt('EV-000005', 'CARD5', { adopt: [wrong] })).body.error, /not the prize of this place/);
  assert.match((await payIt('EV-000005', 'CARD5', { adopt: ['12'] })).body.error, /not complete/);
  assert.match((await payIt('EV-000005', 'CARD5', { adopt: [s7] })).body.error, /another person/);
  r = await payIt('EV-000005', 'CARD5', { adopt: [s5.toLowerCase()] }); assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.tickets.length, 1); assert.equal(r.body.tickets[0].serial, s5); assert.equal(r.body.tickets[0].adopted, true);
  t = row(s5); assert.equal(t.reason, 'prize'); assert.equal(t.status, 'issued'); assert.equal(t.paid_amount, 0); assert.equal(t.cage_id, ''); assert.equal(t.tourney_id, id); assert.equal(t.valid_to, day); assert.equal(t.for_tourney_id, target);
  assert.equal(sql.prepare('SELECT kind FROM tourney_tx WHERE id=?').get(t.prize_tx_id).kind, 'payout');
  assert.equal(cashOf(c5).voided, true); assert.equal(cashOf(c7).voided, false);
  assert.equal(sql.prepare('SELECT COUNT(*) n FROM tickets').get().n, count, 'no new serial');
  assert.match((await payIt('EV-000006', 'CARD6', { adopt: [s5], adopt_other: true })).body.error, /not a presale/);
  // The paper ticket was entered for the wrong player: confirmed, it moves to the winner.
  r = await payIt('EV-000006', 'CARD6', { adopt: [s7], adopt_other: true }); assert.equal(r.status, 200, JSON.stringify(r.body));
  t = row(s7); assert.equal(sql.prepare('SELECT member_no FROM members WHERE id=?').get(t.member_id).member_no, 'EV-000006'); assert.equal(cashOf(c7).voided, true);
}
// Used somewhere: that payment can no longer be cancelled.
v = (await call(`/tournament/${pt}`, 'GET', null, maria)).body;
r = await call('/tournament/create', 'POST', { name: 'Next', config: { ...C.defaultConfig(), buyin: { contrib: 1000, fee: 200, stack: 10000 } } }, maria);
assert.equal((await call(`/tournament/${r.body.id}/register`, 'POST', { action: 'buyin', member_no: '8', method: 'ticket', ticket_serial: prizeT2 }, maria)).status, 200);
const payTx2 = v.tx.find((x) => x.kind === 'payout' && x.entry_id === p5.id && !x.voided);
r = await call(`/tournament/${pt}/void`, 'POST', { tx_id: payTx2.id, reason: 'x' }, maria);
assert.equal(r.status, 409); assert.match(r.body.error, /already used/);

// Promotion tickets cannot be cancelled here (Redeem gives the points back); prize tickets neither.
assert.equal((await call(`/tickets/${prizeT2}/void`, 'POST', { reason: 'x', approved_by: 'Joy' }, maria)).status, 409);

// Admin → Rewards → Tournament Tickets: each ticket gets a serial and shows in Admin → Tickets; voiding the reward cancels it.
r = await call('/rewards/issue', 'POST', { member_no: 'EV-000008', type: 'tournament_ticket', amount: 1200, qty: 2, detail: 'Christmas raffle', ticket_reason: 'marketing', valid_to: '2027-01-31', only_for: 'SuperSunday' }, maria);
assert.equal(r.status, 403, 'staff without an approver: not issued');
r = await call('/rewards/issue', 'POST', { member_no: 'EV-000008', type: 'tournament_ticket', amount: 1200, qty: 2, detail: 'Christmas raffle', ticket_reason: 'marketing', valid_to: '2027-01-31', only_for: 'SuperSunday' }, mgr);
assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(r.body.tickets.length, 2);
const [rw1, rw2] = r.body.tickets.map((x) => x.serial);
t = row(rw1);
assert.equal(t.reason, 'marketing'); assert.equal(t.valid_to, '2027-01-31'); assert.equal(t.only_for, 'SuperSunday'); assert.equal(t.value, 1200);
const rwRow = sql.prepare('SELECT * FROM rewards WHERE id=?').get(t.reward_id);
assert.equal(rwRow.amount, 1200); assert.match(rwRow.detail, new RegExp('Christmas raffle · ticket ' + rw1)); assert.ok(rwRow.approved_at);
assert.equal(sql.prepare("SELECT COUNT(*) n FROM rewards WHERE detail LIKE '%Christmas raffle%'").get().n, 2, 'one reward per ticket');
r = await call('/tickets?q=EV-000008', 'GET', null, mgr);
assert.deepEqual(r.body.tickets.map((x) => x.serial).sort(), [rw1, rw2].sort());
assert.equal(r.body.tickets[0].member_no, 'EV-000008'); assert.ok(r.body.tickets[0].issued_day && r.body.tickets[0].valid_to);
assert.equal((await call('/rewards/' + t.reward_id + '/void', 'POST', { reason: 'wrong member' }, boss)).status, 200);
assert.equal(row(rw1).status, 'void'); assert.equal(row(rw2).status, 'issued');
assert.equal((await call(`/tickets/${rw2}/void`, 'POST', { reason: 'not needed' }, mgr)).status, 200, 'a manager cancels without picking a supervisor');

// A ticket for one tournament (chosen in Rewards): valid until that day, listed for the member at that tournament's buy-in,
// refused at any other tournament.
r = await call('/tournament/create', 'POST', { name: 'Christmas Gift Tournament', day: C.manilaDay(Date.now()), config: { ...C.defaultConfig(), buyin: { contrib: 1000, fee: 200, stack: 20000 } } }, maria);
const xmas = r.body.id;
await call('/tournament/create', 'POST', { name: 'Super Saturday 250K GTD Day 2', day: C.manilaDay(Date.now()) }, maria);
r = await call('/tickets/events', 'GET', null, maria);
assert.ok(!r.body.events.some((x) => /Day 2/.test(x.name)), 'Day 2 is never offered');
assert.deepEqual(r.body.events.find((x) => x.id === xmas), { id: xmas, name: 'Christmas Gift Tournament', day: C.manilaDay(Date.now()), status: 'setup', price: 1200 });
r = await call('/rewards/issue', 'POST', { member_no: 'EV-000007', type: 'tournament_ticket', amount: 1200, detail: 'Freeroll 1st place', ticket_reason: 'other', for_tourney_id: xmas }, mgr);
assert.equal(r.status, 200, JSON.stringify(r.body));
const xt = r.body.tickets[0];
const xday = C.manilaDay(Date.now());
assert.equal(xt.valid_to, xday, 'valid until the tournament day'); assert.equal(xt.for_tourney, `Christmas Gift Tournament (${xday})`);
assert.match(sql.prepare('SELECT detail FROM rewards WHERE id=?').get(row(xt.serial).reward_id).detail, new RegExp(`for Christmas Gift Tournament \\(${xday}\\)`));
r = await call(`/tickets/for?tourney=${xmas}&member_no=EV-000007`, 'GET', null, maria);
assert.deepEqual(r.body.tickets.map((x) => x.serial), [xt.serial], 'offered at the buy-in of that tournament');
assert.equal(r.body.tickets[0].for_tourney, `Christmas Gift Tournament (${xday})`);
assert.deepEqual((await call(`/tickets/for?tourney=${tid}&member_no=EV-000007`, 'GET', null, maria)).body.tickets, [], 'not offered elsewhere');
// The buy-in page checks a typed serial at once: ?tourney says whether it can be used there.
assert.match((await call(`/tickets/${xt.serial}?tourney=${tid}`, 'GET', null, maria)).body.problem, /only for Christmas Gift Tournament/);
assert.equal((await call(`/tickets/${xt.serial}?tourney=${xmas}`, 'GET', null, maria)).body.problem, '');
r = await call(`/tournament/${tid}/register`, 'POST', { action: 'addon', member_no: '3', method: 'ticket', ticket_serial: xt.serial }, maria);
assert.equal(r.status, 409); assert.match(r.body.error, new RegExp(`only for Christmas Gift Tournament \\(${xday}\\)`));
r = await call(`/tournament/${xmas}/register`, 'POST', { action: 'buyin', member_no: '7', method: 'ticket', ticket_serial: xt.serial }, maria);
assert.equal(r.status, 200, JSON.stringify(r.body));
assert.deepEqual((await call(`/tickets/for?tourney=${xmas}&member_no=EV-000007`, 'GET', null, maria)).body.tickets, [], 'used: no longer offered');
sql.prepare("UPDATE tourneys SET status='finished' WHERE id=?").run(pt);
assert.equal((await call('/rewards/issue', 'POST', { member_no: 'EV-000007', type: 'tournament_ticket', amount: 1200, detail: 'x', for_tourney_id: pt }, mgr)).status, 400, 'not for a finished tournament');

// Re-Entry 1,000 / Add-on 1,000 / Double Add-on 2,000 with ₱1,200 tickets: one ticket counts as one ₱1,000 (owner, 19 Dec 2026).
// The second half of a Double: a second ticket, or cash / chips.
{
  r = await call('/tournament/create', 'POST', { name: 'Double test', config: { ...C.defaultConfig(), buyin: { contrib: 1000, fee: 200, stack: 20000 }, rebuy: { ...C.defaultConfig().rebuy, enabled: true, contrib: 1000, fee: 0, stack: 20000 },
    addon: { ...C.defaultConfig().addon, enabled: true, contrib: 1000, fee: 0, stack: 20000, max: 3, double: true, doubleContrib: 2000, doubleFee: 0 } } }, maria);
  const dt = r.body.id, dreg = (b) => call(`/tournament/${dt}/register`, 'POST', b, maria);
  const give = async (no, n, value = 1200) => (await call('/tickets/issue', 'POST', { reason: 'marketing', value, qty: n, member_no: no, approved_by: 'Joy' }, maria)).body.tickets.map((x) => x.serial);
  const [a1, a2, a3, a4, a5] = await give('5', 5);
  await dreg({ action: 'buyin', member_no: '5' }); await dreg({ action: 'buyin', member_no: '6' });
  await call(`/tournament/${dt}/clock`, 'POST', { action: 'start' }, maria); await call(`/tournament/${dt}/clock`, 'POST', { action: 'goto', arg: C.addonBreak(C.defaultConfig()) }, maria);
  // Double Add-on: ticket + ₱1,000 cash.
  r = await dreg({ action: 'addon', member_no: '5', double: true, method: 'ticket', ticket_serial: a1, rest_method: 'cash' });
  assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(r.body.rest, 1000); assert.deepEqual(r.body.tickets.map((x) => x.counts), [1000]);
  let ce = cage().pop();
  assert.deepEqual(ce.legs, [{ a: 'cf', m: 'cash', v: -1000 }, { a: 'tour', m: 'cash', v: 1000 }, { a: 'tour', m: 'cash', v: 1000 }], 'ticket half from the cash float, cash half into the tournament cash');
  assert.equal(ce.pl, null);
  let v = (await call(`/tournament/${dt}`, 'GET', null, maria)).body;
  let tx = v.tx.filter((x) => x.kind === 'addon').pop();
  assert.equal(tx.amount, 1000); assert.equal(tx.ticket_value, 1000); assert.match(tx.note, new RegExp(`^Double · Ticket ${a1} \\+ cash ₱1,000$`)); assert.equal(C.units(tx), 2);
  // Double Add-on: two tickets.
  r = await dreg({ action: 'addon', member_no: '5', double: true, method: 'ticket', ticket_serial: a2, ticket_serial2: a3 });
  assert.equal(r.status, 200, JSON.stringify(r.body)); assert.deepEqual(r.body.tickets.map((x) => x.counts), [1000, 1000]); assert.equal(r.body.rest, 0);
  assert.deepEqual(cage().pop().legs, [{ a: 'cf', m: 'cash', v: -2000 }, { a: 'tour', m: 'cash', v: 2000 }]);
  assert.equal(row(a2).status, 'used'); assert.equal(row(a3).status, 'used'); assert.equal(row(a2).used_tx_id, row(a3).used_tx_id);
  v = (await call(`/tournament/${dt}`, 'GET', null, maria)).body;
  assert.equal(v.summary.contributions, 2000 + 2000 + 2000, 'prize pool full');
  // Same ticket twice, or a second ticket on a single: refused.
  assert.match((await dreg({ action: 'addon', member_no: '6', double: true, method: 'ticket', ticket_serial: a4, ticket_serial2: a4 })).body.error, /same ticket/);
  assert.match((await dreg({ action: 'addon', member_no: '6', method: 'ticket', ticket_serial: a4, ticket_serial2: a5 })).body.error, /only for a Double/);
  // Single Add-on with a ₱1,200 ticket: counts ₱1,000. A ₱600 ticket cannot pay ₱1,000.
  r = await dreg({ action: 'addon', member_no: '6', method: 'ticket', ticket_serial: a4 }); assert.equal(r.status, 200); assert.deepEqual(r.body.tickets.map((x) => x.counts), [1000]);
  const [low] = await give('6', 1, 600);
  assert.match((await dreg({ action: 'addon', member_no: '6', double: true, method: 'ticket', ticket_serial: low, rest_method: 'chips' })).body.error, /worth ₱600; this costs ₱1,000/);
  // Double with ticket + chips.
  r = await dreg({ action: 'addon', member_no: '6', double: true, method: 'ticket', ticket_serial: a5, rest_method: 'chips' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(cage().pop().legs, [{ a: 'cf', m: 'cash', v: -1000 }, { a: 'tour', m: 'cash', v: 1000 }, { a: 'chip', m: 'chips', v: 1000 }]);
  // Cancelling the two-ticket Double gives both tickets back.
  v = (await call(`/tournament/${dt}`, 'GET', null, maria)).body;
  tx = v.tx.find((x) => x.note.includes(a2));
  assert.equal((await call(`/tournament/${dt}/void`, 'POST', { tx_id: tx.id, reason: 'test' }, maria)).status, 200);
  assert.equal(row(a2).status, 'issued'); assert.equal(row(a3).status, 'issued');
  // Report: tickets counted one by one; the cash half is collected money.
  const rep = C.buildReport((await call(`/tournament/${dt}`, 'GET', null, maria)).body);
  assert.equal(rep.addon.collected, 1000 + 1000, 'cash half + chips half');
}

// Cage close: the day's tickets (issued / used / cancelled) and what is still owed at the end of the day.
{
  const d = (await call('/tickets/day?day=' + today, 'GET', null, maria)).body;
  const all = sql.prepare('SELECT * FROM tickets').all();
  const issuedToday = all.filter((t) => t.issued_day === today);
  assert.equal(d.issued.list.length, issuedToday.length);
  assert.equal(d.issued.count, issuedToday.filter((t) => t.status !== 'void').length, 'cancelled the same day: not counted');
  assert.ok(d.used.count >= 1 && d.used.list.every((t) => t.used_at));
  const open = all.filter((t) => t.status === 'issued' && t.valid_to >= today);
  assert.equal(d.owed.count, open.length); assert.equal(d.owed.value, open.reduce((a, t) => a + t.value, 0));
  assert.equal(d.issued_to_date.count, all.filter((t) => t.status !== 'void').length);
  assert.equal((await call('/tickets/day?day=2026-01-01', 'GET', null, maria)).body.owed.count, 0, 'nothing owed before any ticket');
}

// Month report: issued / used / not used, the cost and what the tickets brought.
{
  const get = async (m, t = mgr) => (await call('/tickets/report?month=' + m, 'GET', null, t));
  const month = today.slice(0, 7), all = sql.prepare('SELECT k.*, t.day tday FROM tickets k LEFT JOIN tourneys t ON t.id=k.used_tourney_id').all(), d = (await get('all')).body;
  assert.equal(d.totals.issued.count, all.length); assert.equal(d.lists.used.length, all.filter((t) => t.status === 'used').length);
  assert.equal(d.totals.open_now.count, all.filter((t) => t.status === 'issued').length);
  assert.deepEqual(d.lists.open.map((t) => t.valid_to), d.lists.open.map((t) => t.valid_to).sort(), 'the first to expire on top');
  const T = d.totals; assert.equal(T.issued.count - T.used.count - T.expired.count - T.voided.count, T.open_now.count, 'every ticket is in exactly one place');
  assert.equal(T.issued.value - T.used.value - T.expired.value - T.voided.value, T.open_now.value);
  for (const k of ['issued', 'used', 'expired', 'voided']) assert.equal(d.by_reason.reduce((a, r) => a + r[k].count, 0), T[k].count, k);
  const one = (s) => d.lists.used.find((t) => t.serial === s);
  assert.equal(one(comp).cost, 1200, 'the full value, as in Rewards');
  assert.equal(one(pre).cost, 0, 'presale: the guest paid'); assert.equal(one(prizeT2).cost, 0, 'prize: in the prize pool already');
  assert.equal(T.cost, d.lists.used.reduce((a, t) => a + t.cost, 0)); assert.equal(T.cost, d.by_reason.reduce((a, r) => a + r.cost, 0)); assert.equal(T.cost, d.by_tournament.reduce((a, x) => a + x.cost, 0));
  // Same as Rewards: the cost of the used tickets is what their Rewards records say.
  assert.equal(T.cost, sql.prepare("SELECT SUM(r.amount) v FROM rewards r JOIN tickets k ON k.reward_id=r.id WHERE k.status='used' AND r.voided=0").get().v);
  // Months: start + issued − used − expired − cancelled = end; an empty month is empty.
  const m = (await get(month)).body.totals;
  assert.equal(m.open_start.count + m.issued.count - m.used.count - m.expired.count - m.voided.count, m.open_end.count);
  assert.equal((await get('2026-01')).body.lists.used.length, 0); assert.equal((await get('2026-13')).status, 400);
  // What they brought: members 5 and 6 also paid their buy-ins and the cash / chip halves themselves; cash-game hours that day, once per player.
  const xm = d.by_tournament.find((x) => x.id === xmas), dbl = d.by_tournament.find((x) => x.name === 'Double test');
  assert.equal(dbl.players, 2); assert.equal(dbl.also_paid, 2 * 1200 + 1000 + 1000); assert.equal(dbl.fees, 400); assert.equal(xm.also_paid, 0);
  const m7 = sql.prepare("SELECT id FROM members WHERE member_no='EV-000007'").get().id, at = Date.parse(xday + 'T20:00:00+08:00') / 1000;
  sql.prepare("INSERT INTO play_sessions(session_key,member_id,member_ref,play_date,start_at,end_at,active_seconds,created_at) VALUES('tkr',?,'x',?,?,?,7200,0)").run(m7, xday, at, at + 7200);
  assert.equal((await get('all')).body.by_tournament.find((x) => x.id === xmas).cash_seconds, 7200);
  // Money is for managers; the lists are for everyone who sees the page.
  const s = (await get('all', maria)).body;
  assert.equal(s.manager, false); assert.equal(s.lists.issued.length, all.length); assert.ok(!('cost' in s.totals) && !s.by_tournament && !('cost' in s.lists.used[0]) && !('cost' in s.by_reason[0]));
  // Tournament Report: the same cost, and Earnings are unchanged by it.
  const tm = v.tourney.day.slice(0, 7), rep = (await call('/tournament/month?m=' + tm, 'GET', null, boss)).body;
  assert.equal(rep.totals.ticketCost, (await get(tm)).body.totals.cost); assert.equal(rep.tournaments.reduce((a, x) => a + x.ticketCost, 0) + (rep.tournaments.some((x) => x.id === xmas) ? 0 : xm.cost), rep.totals.ticketCost, 'one not started yet is only in the total');
  assert.equal(rep.totals.earnings, Math.round(rep.tournaments.reduce((a, x) => a + x.regNet + x.service - x.overlay - x.discount, 0) * 100) / 100);
}

// A new month starts again at 001 (business month: 1 Jan 2027 10:00 Manila is still 31 Dec).
assert.match((await newSerials(env, Date.UTC(2027, 0, 5, 6) / 1000, 1))[0].serial, /^27-01-001-[A-Z]$/);
assert.match((await newSerials(env, Date.UTC(2027, 0, 1, 2) / 1000, 1))[0].serial, /^26-12-\d{3}-[A-Z]$/);
console.log('PASS tickets: serials, issue (free / presale), use at buy-in (bearer, value, only-for, expiry, double use), money, cancel, edit, expiry, prize tickets');

// A prize ticket that expires unused comes off the overlay of the tournament that gave it (owner, 28 Dec 2026); a used one stays a cost.
{
  const p = sql.prepare("SELECT k.*, t.day FROM tickets k JOIN tourneys t ON t.id=k.tourney_id WHERE k.reason='prize' AND k.status IN ('issued','used') AND COALESCE(json_extract(t.config,'$.test'),0)=0 LIMIT 1").get();
  assert.ok(p, 'a prize ticket to test with');
  const rep = async () => { const b = (await call('/tournament/month?m=' + p.day.slice(0, 7), 'GET', null, boss)).body; return { r: b.tournaments.find((x) => x.id === p.tourney_id), T: b.totals }; };
  const a = await rep(), was = a.r.prizeExpired;
  sql.prepare("UPDATE tickets SET status='issued',valid_to='2026-01-01' WHERE id=?").run(p.id);
  const b = await rep();
  assert.equal(b.r.prizeExpired, was + p.value); assert.equal(b.r.overlay, a.r.overlay, 'the prize pool itself does not change');
  assert.equal(b.r.overlayCost, a.r.overlayCost - p.value); assert.equal(b.r.earnings, a.r.earnings + p.value); assert.equal(b.T.earnings, a.T.earnings + p.value);
  assert.equal(sql.prepare('SELECT status FROM tickets WHERE id=?').get(p.id).status, 'expired');
  const c = cage().find((x) => x.type === 'ticket_expire' && x.summary.includes(p.serial));
  assert.deepEqual(c.pl, { cat: 'Tournament overlay', v: p.value });
  assert.equal((await rep()).r.earnings, b.r.earnings, 'taken off once');
}
console.log('expired prize ticket test passed');
