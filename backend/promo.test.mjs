import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import worker from './worker.mjs';
import { staffSql } from './create-staff.mjs';
import { earnLines, firstBuyIns } from './promo.mjs';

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
for (let i = 1; i <= 4; i++) ins.run('EV-00000' + i, 'First' + i, 'Last' + i, 'Nick' + i, 'Taiwan', 'active');
const mid = (n) => sql.prepare('SELECT id FROM members WHERE member_no=?').get('EV-00000' + n).id;

// The Christmas promotion is set up by the schema, once.
let r = await call('/promo-points', 'GET', null, maria);
assert.equal(r.status, 200);
assert.equal(r.body.campaigns.filter((c) => c.name === 'Christmas Cash Game Rewards').length, 1);
assert.deepEqual(r.body.campaigns.find((c) => c.name === 'Christmas Cash Game Rewards').options.map((o) => [o.points, o.value]), [[15, 600], [25, 1200]]);
assert.ok(r.body.supervisors.includes('Phoebe'));
// SuperSunday points: same rules, 25 points = ₱1,000 SuperSunday Ticket, 25 Dec 2026 – 24 Jan 2027.
{ const ss = r.body.campaigns.filter((c) => c.name === 'SuperSunday Cash Game Rewards'); assert.equal(ss.length, 1);
  assert.deepEqual([ss[0].from_day, ss[0].to_day, ss[0].rounding], ['2026-12-25', '2027-01-24', 'hour']);
  assert.deepEqual(ss[0].rules.map((x) => [x.blinds, x.min_buy_in, x.rate]), [['25 / 50', 5000, 1], ['50 / 100', 10000, 2.5]]);
  assert.deepEqual(ss[0].options.map((o) => [o.name, o.points, o.value]), [['SuperSunday Ticket', 25, 1000]]); }
assert.equal(r.body.campaigns.find((c) => c.name === 'Christmas Cash Game Rewards').rounding, 'hour', 'Christmas: full hours only');
// The full-hours change runs once: a manager's later choice is not undone by the next deploy.
sql.prepare("UPDATE promo_campaigns SET rounding='minute' WHERE name='Christmas Cash Game Rewards'").run(); sql.exec(schema);
assert.equal(sql.prepare("SELECT rounding FROM promo_campaigns WHERE name='Christmas Cash Game Rewards'").get().rounding, 'minute');
sql.prepare("UPDATE promo_campaigns SET rounding='hour' WHERE name='Christmas Cash Game Rewards'").run();

// Pure maths. Business day "D" here = calendar day; rates 1 and 2.5; the first buy-in of each sitting must reach the minimum.
const c0 = { from_day: '2026-12-07', to_day: '2026-12-24', rounding: 'hour', rules: [{ blinds: '25 / 50', min_buy_in: 5000, rate: 1 }, { blinds: '50 / 100', min_buy_in: 10000, rate: 2.5 }] };
const T = (d, h) => Date.parse(`${d}T${String(h).padStart(2, '0')}:00:00+08:00`) / 1000;
const S = (d, h, hrs, blinds, fb, extra = {}) => ({ member_id: 1, day: d, start_at: T(d, h), end_at: T(d, h) + hrs * 3600, active_seconds: hrs * 3600, blinds, first_buy_in: fb, ...extra });
let L = earnLines([S('2026-12-08', 14, 3, '25 / 50', 3000), S('2026-12-08', 17, 2.5, '25/50', 5000), S('2026-12-09', 14, 2, '50 / 100', 10000), S('2026-12-09', 16, 1, '100 / 200', 50000)], c0);
const line = (d, b) => L.find((l) => l.day === d && l.blinds === b);
assert.equal(line('2026-12-08', '25 / 50').points_c, 200, 'first sitting ₱3,000 does not count; second sitting 2.5 h → 2 full hours');
assert.match(line('2026-12-08', '25 / 50').reason, /First buy-in ₱3,000 is under ₱5,000/);
assert.equal(line('2026-12-09', '50 / 100').points_c, 500, '2 h × 2.5');
assert.equal(L.length, 2, '100/200 is not in the promotion');
L = earnLines([S('2026-12-06', 22, 4, '25 / 50', 5000)], { ...c0, rounding: 'minute' });
assert.equal(L[0].points_c, 200, 'only the 2 hours after midnight on the first day count');
L = earnLines([S('2026-12-08', 14, 5 / 3, '25 / 50', 5000), S('2026-12-09', 14, 5 / 3, '25 / 50', 5000), S('2026-12-09', 18, 0.5, '50 / 100', 10000)], c0);
assert.equal(L.reduce((a, l) => a + l.points_c, 0), 200, '1h40m on two days = 1 + 1 hour; 30 min at 50/100 = 0');

// First buy-in: from the cage seating (add-ons ignored), carried over a table move, else the seat's buy-in.
const F = firstBuyIns([
  { member_id: 1, table_name: 'T1', seat: 3, start_at: 1000, end_at: 5000, buy_in: 12000 },
  { member_id: 1, table_name: 'T2', seat: 5, start_at: 5010, end_at: 9000, buy_in: null, transfer_note: 'from T1' },
  { member_id: 1, table_name: 'T1', seat: 1, start_at: 20000, end_at: 25000, buy_in: 6000 }
], [{ member_id: 1, amount: 4000, seated_at: 1003, table_name: 'T1', seat: 3 }]);
assert.deepEqual(F.map((x) => [x.first_buy_in, x.fb_source]), [[4000, 'cage'], [4000, 'moved'], [6000, 'seat']]);

// A promotion running now, so redemption is open.
const now = Math.floor(Date.now() / 1000), ld = (t) => new Date((t + 8 * 3600) * 1000).toISOString().slice(0, 10);
const from = ld(now - 5 * 86400), to = ld(now + 5 * 86400);
const cfg = { name: 'Test promo', from_day: from, to_day: to, rules: c0.rules, options: [{ key: 'kob', name: 'KO Bounty Ticket', points: 15, value: 600 }, { key: 'xmas', name: 'Gift Ticket', points: 25, value: 1200 }] };
assert.equal((await call('/promo-points', 'POST', cfg, maria)).status, 403, 'staff cannot set up promotions');
assert.equal((await call('/promo-points', 'POST', { ...cfg, rules: [{ blinds: 'x', min_buy_in: 1, rate: 1 }] }, mgr)).status, 400);
r = await call('/promo-points', 'POST', cfg, mgr); assert.equal(r.status, 200); const id = r.body.id;

// Member 1: day A 25/50 10h (₱5,000) + day B 50/100 3h (₱10,000) = 10 + 7.5 = 17.5. Member 2: 50/100 with ₱8,000 → 0. Unmatched name.
const dA = ld(now - 3 * 86400), dB = ld(now - 2 * 86400);
const ps = sql.prepare("INSERT INTO play_sessions(session_key,member_id,member_ref,play_date,table_name,seat,game_type,blinds,start_at,end_at,active_seconds,rest_seconds,buy_in,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,0,?,0)");
ps.run('a', mid(1), 'Nick1', dA, 'T1', 1, 'NLH', '25 / 50', T(dA, 13), T(dA, 23), 36000, 5000);
ps.run('b', mid(1), 'Nick1', dB, 'T2', 1, 'NLH', '50 / 100', T(dB, 14), T(dB, 17), 10800, 10000);
ps.run('c', mid(2), 'Nick2', dB, 'T2', 2, 'NLH', '50 / 100', T(dB, 14), T(dB, 18), 14400, 8000);
ps.run('e', mid(3), 'Nick3', dA, 'T3', 4, 'NLH', '25 / 50', T(dA, 14), T(dA, 18), 14400, 6000);
sql.prepare("INSERT INTO ppm_waiting(member_id,member_no,name,amount,status,created_at,seated_at,table_name,seat) VALUES(?,?,?,3000,'seated',?,?,'T3',4)").run(mid(3), 'EV-000003', 'Nick3', T(dA, 14) - 60, T(dA, 14));
ps.run('d', null, 'Mystery', dB, 'T1', 3, 'NLH', '25 / 50', T(dB, 14), T(dB, 16), 7200, 5000);

r = await call(`/promo-points/${id}/board`, 'GET', null, maria);
assert.equal(r.status, 200);
const p1 = r.body.players.find((p) => p.member_no === 'EV-000001'), p2 = r.body.players.find((p) => p.member_no === 'EV-000002');
assert.equal(p1.available, 17.5); assert.equal(p1.can_redeem, true);
assert.equal(p2.available, 0); assert.equal(p2.not_counted, 1);
const p3 = r.body.players.find((p) => p.member_no === 'EV-000003');
assert.equal(p3.available, 0, 'sat down with ₱3,000 and topped up to ₱6,000: not counted'); assert.equal(p3.not_counted, 1);
assert.equal(r.body.unmatched.sessions, 1); assert.deepEqual(r.body.unmatched.names, ['Mystery']);

r = await call(`/promo-points/${id}/member/1`, 'GET', null, maria);
assert.equal(r.body.earned, 17.5); assert.equal(r.body.lines.length, 2); assert.equal(r.body.sessions.length, 2);

// Redeem: supervisor needed; 25 too many; 15 OK → ₱600 Tournament Tickets reward in the member's Rewards.
assert.equal((await call(`/promo-points/${id}/member/1/redeem`, 'POST', { option: 'kob' }, maria)).status, 403);
assert.equal((await call(`/promo-points/${id}/member/1/redeem`, 'POST', { option: 'kob', approved_by: 'Phoebe' }, sen)).status, 403, 'senior dealer read only');
assert.equal((await call(`/promo-points/${id}/member/1/redeem`, 'POST', { option: 'xmas', approved_by: 'Phoebe' }, maria)).status, 409);
r = await call(`/promo-points/${id}/member/1/redeem`, 'POST', { option: 'kob', approved_by: 'phoebe' }, maria);
assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(r.body.available, 2.5);
let rw = sql.prepare('SELECT * FROM rewards WHERE member_id=?').all(mid(1));
assert.equal(rw.length, 1); assert.equal(rw[0].type, 'tournament_ticket'); assert.equal(rw[0].amount, 600); assert.equal(rw[0].approved_by, 'Phoebe'); assert.ok(rw[0].approved_at);
assert.match(rw[0].detail, /Test promo: KO Bounty Ticket \(15 pts\)/);
assert.equal((await call(`/promo-points/${id}/member/1/redeem`, 'POST', { option: 'kob', approved_by: 'Phoebe' }, maria)).status, 409, 'only 2.5 left');

// Manager adds points with a reason; staff cannot.
assert.equal((await call(`/promo-points/${id}/member/1/adjust`, 'POST', { points: 13, reason: 'PPM missed 13h' }, maria)).status, 403);
assert.equal((await call(`/promo-points/${id}/member/1/adjust`, 'POST', { points: 13 }, mgr)).status, 400);
assert.equal((await call(`/promo-points/${id}/member/1/adjust`, 'POST', { points: 12.5, reason: 'PPM missed T3 on ' + dA }, mgr)).status, 200);
r = await call(`/promo-points/${id}/member/1`, 'GET', null, maria);
assert.equal(r.body.available, 15); assert.equal(r.body.redeemed, 15); assert.equal(r.body.adjusted, 12.5);

// Ticket used at a tournament; not twice; master voids → points and reward come back / void.
const tk = r.body.log.find((l) => l.kind === 'redeem');
assert.match(tk.ticket_serial, /^\d{2}-\d{2}-\d{3}-[A-Z]$/, 'a redeemed ticket gets a serial number'); assert.equal(tk.ticket_status, 'issued');
r = await call(`/promo-points/ledger/${tk.id}/used`, 'POST', { note: 'Wed bounty' }, maria);
assert.equal(r.status, 409); assert.match(r.body.error, /serial/, 'used only through its serial at the tournament buy-in');
assert.equal((await call(`/promo-points/ledger/${tk.id}/void`, 'POST', { reason: 'test' }, mgr)).status, 403, 'master only');
assert.equal((await call(`/promo-points/ledger/${tk.id}/void`, 'POST', { reason: 'wrong player' }, boss)).status, 200);
r = await call(`/promo-points/${id}/member/1`, 'GET', null, maria);
assert.equal(r.body.available, 30);
assert.equal(sql.prepare('SELECT voided FROM rewards WHERE id=?').get(tk.reward_id).voided, 1);
assert.equal(sql.prepare('SELECT status FROM tickets WHERE serial=?').get(tk.ticket_serial).status, 'void', 'the ticket is cancelled with the redemption');

// Admin → Rewards → Tournament Tickets for promotion points: same as Redeem (points taken, serial ticket).
{
  const no = 'EV-000004';
  assert.equal((await call(`/promo-points/${id}/member/4/adjust`, 'POST', { points: 30, reason: 'test points' }, mgr)).status, 200);
  r = await call('/rewards/issue', 'POST', { member_no: no, type: 'tournament_ticket', amount: 600, detail: 'PLAYING HOURS', ticket_reason: 'promo', campaign_id: id, option: 'kob' }, mgr);
  assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(r.body.tickets[0].points_left, 15);
  let t = sql.prepare('SELECT * FROM tickets WHERE serial=?').get(r.body.tickets[0].serial);
  assert.equal(t.reason, 'promo'); assert.ok(t.promo_ledger_id); assert.equal(sql.prepare('SELECT amount FROM rewards WHERE id=?').get(t.reward_id).amount, 600);
  r = await call('/rewards/issue', 'POST', { member_no: no, type: 'tournament_ticket', amount: 1200, detail: 'x', ticket_reason: 'promo', campaign_id: id, option: 'xmas' }, mgr);
  assert.equal(r.status, 409); assert.match(r.body.error, /Not enough points/);
  // A ticket given in Rewards as a plain ticket by mistake: take the points afterwards (no second reward / ticket).
  r = await call('/rewards/issue', 'POST', { member_no: no, type: 'tournament_ticket', amount: 600, detail: 'PLAYING HOURS', ticket_reason: 'marketing' }, mgr);
  const plain = r.body.tickets[0].serial, rewardsBefore = sql.prepare('SELECT COUNT(*) n FROM rewards').get().n;
  assert.equal((await call(`/promo-points/${id}/member/${no}/attach`, 'POST', { serial: plain, option: 'kob' }, maria)).status, 403, 'staff need a supervisor');
  r = await call(`/promo-points/${id}/member/${no}/attach`, 'POST', { serial: plain.toLowerCase(), option: 'kob' }, mgr);
  assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(r.body.available, 0);
  t = sql.prepare('SELECT * FROM tickets WHERE serial=?').get(plain);
  assert.equal(t.reason, 'promo'); assert.match(t.source, /Test promo: KO Bounty Ticket/);
  assert.equal(sql.prepare('SELECT reward_id FROM promo_ledger WHERE id=?').get(t.promo_ledger_id).reward_id, t.reward_id, 'the same reward');
  assert.equal(sql.prepare('SELECT COUNT(*) n FROM rewards').get().n, rewardsBefore, 'no second reward');
  assert.equal((await call(`/promo-points/${id}/member/${no}/attach`, 'POST', { serial: plain, option: 'kob' }, mgr)).status, 409, 'already linked');
  // Voiding that redemption gives the points back and cancels the ticket.
  assert.equal((await call(`/promo-points/ledger/${t.promo_ledger_id}/void`, 'POST', { reason: 'test' }, boss)).status, 200);
  assert.equal(sql.prepare('SELECT status FROM tickets WHERE serial=?').get(plain).status, 'void');
  r = await call(`/promo-points/${id}/member/4`, 'GET', null, maria); assert.equal(r.body.available, 15, 'the attached ticket\'s points came back');
  sql.prepare('DELETE FROM promo_ledger WHERE member_id=?').run(mid(4)); // keep the ledger checks below as they were
}

// Items (e.g. a jacket): limited stock, handed over at once, Merchandise in Rewards.
r = await call(`/promo-points/${id}`, 'PUT', { ...cfg, options: [...cfg.options, { key: 'jacket', name: 'Everest Jacket', points: 10, value: 2500, kind: 'item', stock: 1 }] }, mgr);
assert.equal(r.status, 200, JSON.stringify(r.body));
assert.equal((await call(`/promo-points/${id}`, 'PUT', { ...cfg, options: [{ key: 'j', name: 'J', points: 10, value: 1, kind: 'item', stock: -1 }] }, mgr)).status, 400);
r = await call(`/promo-points/${id}/member/1/redeem`, 'POST', { option: 'jacket', approved_by: 'Cey', note: 'size L' }, maria);
assert.equal(r.status, 200, JSON.stringify(r.body));
const jk = sql.prepare("SELECT * FROM promo_ledger WHERE option_key='jacket'").get();
assert.ok(jk.used_at); assert.match(jk.used_note, /Handed over size L/);
assert.equal(sql.prepare('SELECT type FROM rewards WHERE id=?').get(jk.reward_id).type, 'merchandise');
assert.match((await call(`/promo-points/${id}/member/1/redeem`, 'POST', { option: 'jacket', approved_by: 'Cey' }, maria)).body.error, /none left/);
r = await call(`/promo-points/${id}/board`, 'GET', null, maria);
assert.equal(r.body.campaign.options.find((o) => o.key === 'jacket').left, 0);

// Ledger across promotions.
r = await call(`/promo-points/ledger?from=${ld(now - 86400)}&to=${ld(now + 86400)}`, 'GET', null, maria);
assert.equal(r.status, 200);
assert.equal(r.body.rows.length, 3, 'voided ticket, adjustment, jacket');
assert.equal(r.body.totals.count, 1); assert.equal(r.body.totals.value, 2500);
assert.equal(r.body.items[0].option_name, 'Everest Jacket'); assert.equal(r.body.items[0].kind, 'item');
assert.equal((await call(`/promo-points/ledger?from=x&to=y`, 'GET', null, maria)).status, 400);

// Closed promotion: no more redemptions.
sql.prepare("UPDATE promo_campaigns SET to_day=? WHERE id=?").run(ld(now - 86400), id);
assert.match((await call(`/promo-points/${id}/member/1/redeem`, 'POST', { option: 'kob', approved_by: 'Phoebe' }, maria)).body.error, /closed/);
console.log('promo tests passed');
