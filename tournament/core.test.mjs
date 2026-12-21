import assert from 'node:assert/strict';
import * as C from './core.js';

// ITM: base is buy-ins + rebuys; 7/10/12 round up, 15 rounds down.
const P = (n, t) => C.paidPlaces(n, { template: t });
assert.equal(P(100, 'p15'), 15, '50 buy-ins + 50 rebuys at 15% = 15');
assert.equal(P(100, 'p7'), 7, 'float 7.000000000000001 must not become 8');
assert.equal(P(100, 'p10'), 10); assert.equal(P(100, 'p12'), 12);
assert.equal(P(150, 'p7'), 11); assert.equal(P(10, 'p12'), 2); assert.equal(P(10, 'p15'), 1);
assert.equal(P(200, 'p15'), 30); assert.equal(P(6, 'p15'), 1, 'at least one place');
assert.equal(P(0, 'p10'), 0);
assert.equal(C.paidPlaces(30, { template: 'p15', min: 3 }), 4);
assert.equal(C.paidPlaces(5, { template: 'custom', places: 9 }), 5, 'never more places than entries');

// Percentages add up to 100; groups of three from 10th.
for (const n of [1, 2, 3, 7, 10, 12, 15, 30, 45]) {
  const p = C.payoutPercents(n);
  assert.equal(p.length, n); assert.equal(Math.round(p.reduce((s, v) => s + v, 0) * 10) / 10, 100);
  for (let i = 1; i < n; i++) assert.ok(p[i] <= p[i - 1], 'never more than the place above');
}
assert.deepEqual(C.payoutPercents(7), [35, 22, 14, 10, 8, 6, 5]);
for (let n = 1; n <= 10; n++) assert.equal(Math.round(C.PAYOUT_CHART[n].reduce((a, v) => a + v, 0) * 10) / 10, 100, 'chart ' + n + ' adds up');
assert.equal(C.paidPlaces(100, { template: 'p8' }), 8); assert.equal(C.paidPlaces(30, { template: 'p8' }), 3);
const p15 = C.payoutPercents(15); assert.equal(p15[0], 25.7); assert.equal(p15[9], p15[11]); assert.equal(p15[12], p15[14]);
// Fixed chart 1–60: adds up to 100, never more than the place above, and from 11 on, one more paid place never raises any place.
for (let n = 1; n <= 60; n++) {
  const r = C.PAYOUT_CHART[n]; assert.equal(r.length, n); assert.equal(Math.round(r.reduce((a, v) => a + v, 0) * 10) / 10, 100, 'chart ' + n);
  for (let i = 1; i < n; i++) assert.ok(r[i] <= r[i - 1], `chart ${n}: place ${i + 1}`);
  if (n > 10) for (let i = 0; i < n - 1; i++) assert.ok(r[i] <= C.PAYOUT_CHART[n - 1][i], `chart ${n}: place ${i + 1} went up from ${n - 1} paid`);
}
assert.equal(C.payoutPercents(11)[0], 29, '11 paid: 1st is less than with 10 paid (30%)');

// Amounts: rounded down to ₱100, leftover to first, total exact.
const a = C.payoutAmounts(100000, 15);
assert.equal(a.reduce((s, v) => s + v, 0), 100000);
assert.ok(a.slice(1).every((v) => v % 100 === 0));
assert.equal(a[9], a[10]);
assert.deepEqual(C.payoutAmounts(10000, 1), [10000]);
assert.deepEqual(C.tieShares([500, 300, 201], 2, 3), [251, 250]);

// Prize pool modes.
assert.deepEqual(C.prizePool({ mode: 'guaranteed', guarantee: 10000 }, 3000), { pool: 10000, contributions: 3000, service: 0, leaderboard: 0, net: 3000, overlay: 7000 });
assert.equal(C.prizePool({ mode: 'guaranteed', guarantee: 10000 }, 12000).overlay, 0);
assert.equal(C.prizePool({ mode: 'normal' }, 5000).pool, 5000);
assert.equal(C.prizePool({ mode: 'manual', manual: 8000 }, 9000).overlay, -1000);

// Service fee 10% + ticket prizes for 1st–3rd: 20,000 → 18,000 → 18,000 − 3,600 split as cash.
const pz = { mode: 'normal', unit: 100, servicePct: 10, leaderboardPct: 0, tickets: [{ from: 1, to: 3, value: 1200, note: 'Ticket' }] };
const pp = C.prizePool(pz, 20000); assert.equal(pp.service, 2000); assert.equal(pp.pool, 18000);
const pl3 = C.payoutList({ itm: { template: 'p10' }, prize: pz }, 40, pp.pool);
assert.equal(pl3.places, 4); assert.equal(pl3.tickets, 3600); assert.equal(pl3.rows.reduce((a, r) => a + r.amount, 0), 14400);
assert.equal(pl3.rows[0].note, 'Ticket'); assert.equal(pl3.rows[3].ticket, 0);
assert.equal(C.prizePool({ servicePct: 5, leaderboardPct: 2, mode: 'guaranteed', guarantee: 10000 }, 10000).overlay, 700);
assert.throws(() => C.cleanConfig({ prize: { servicePct: 12 } }), /0–10%/); assert.throws(() => C.cleanConfig({ prize: { leaderboardPct: 4 } }), /0–3%/);

// Clock: runs on by itself, pause / add time / next.
const L = [{ type: 'level', sb: 100, bb: 100, ante: 100, minutes: 15 }, { type: 'level', sb: 100, bb: 200, ante: 200, minutes: 15 }, { type: 'break', minutes: 10 }, { type: 'level', sb: 200, bb: 400, ante: 400, minutes: 15 }];
const t0 = 1_000_000;
let ck = C.clockAction(L, { idx: 0 }, 'start', t0);
assert.equal(C.clockAt(L, ck, t0 + 60000).remaining, 14 * 60000);
let at = C.clockAt(L, ck, t0 + 16 * 60000); assert.equal(at.idx, 1); assert.equal(at.remaining, 14 * 60000);
assert.equal(C.clockAt(L, ck, t0 + 31 * 60000).idx, 2);
assert.equal(C.itemLabel(L, 2), 'Break 1'); assert.equal(C.itemLabel(L, 3), 'Level 3');
assert.equal(C.nextBreakIn(L, C.clockAt(L, ck, t0)), 30 * 60000);
ck = C.clockAction(L, ck, 'pause', t0 + 5 * 60000);
assert.equal(C.clockAt(L, ck, t0 + 99 * 60000).remaining, 10 * 60000, 'paused clock stays');
ck = C.clockAction(L, ck, 'add', t0, 60); assert.equal(C.clockAt(L, ck, 0).remaining, 11 * 60000);
ck = C.clockAction(L, ck, 'next', t0); assert.deepEqual([C.clockAt(L, ck, 0).idx, C.clockAt(L, ck, 0).remaining], [1, 15 * 60000]);
const end = C.clockAt(L, C.clockAction(L, { idx: 0 }, 'start', t0), t0 + 999 * 60000); assert.equal(end.idx, 3); assert.equal(end.ended, true);
assert.equal(C.blindsText(L[1]), '100 / 200 / 200');

// Late registration: open before the start, closes at the END of the chosen item.
const cfg = { lateRegIdx: 1 };
assert.equal(C.regOpen(L, cfg, { started: false }), true);
ck = C.clockAction(L, { idx: 0 }, 'start', t0);
assert.equal(C.regOpen(L, cfg, C.clockAt(L, ck, t0 + 20 * 60000)), true);
assert.equal(C.lateRegLeft(L, cfg, C.clockAt(L, ck, t0 + 20 * 60000)), 10 * 60000);
assert.equal(C.regOpen(L, cfg, C.clockAt(L, ck, t0 + 31 * 60000)), false);
assert.equal(C.regOpen(L, { lateRegIdx: -1 }, C.clockAt(L, ck, t0)), false);
assert.equal(C.regOpen(L, { lateRegIdx: 3, regClosed: true }, C.clockAt(L, ck, t0)), false);

// Seats: tables fill in their listed order (next table only when those in play are full), no double seats.
let seq = 0; const rand = () => ((seq = (seq * 9301 + 49297) % 233280) / 233280);
const tables = [{ name: 'T1', seats: 9, open: true }, { name: 'T2', seats: 9, open: true }, { name: 'T3', seats: 9, open: true }];
let players = [];
for (let i = 0; i < 20; i++) { const s = C.assignSeat(tables, players, rand); players.push({ id: i, ...s }); }
assert.deepEqual(C.tableCounts(tables, players).map((t) => t.n), [9, 9, 2]);
assert.equal(new Set(players.map((p) => p.table + p.seat)).size, 20);
// Default room: T5 → T3 → T2 → T1, 36 seats, then the waiting list.
{ const dt = C.defaultConfig().tables, ps = [];
  assert.deepEqual(dt.map((t) => t.name), ['T5', 'T3', 'T2', 'T1']);
  for (let i = 0; i < 36; i++) { const s = C.assignSeat(dt, ps, rand); assert.ok(s); ps.push({ id: i, ...s }); if (i === 0) assert.equal(s.table, 'T5'); if (i === 9) assert.equal(s.table, 'T3'); if (i === 27) assert.equal(s.table, 'T1'); }
  assert.equal(C.assignSeat(dt, ps, rand), null, '37th player → waiting list');
  // A bust at T3 refills T3, not a new table.
  const left = ps.filter((p) => !(p.table === 'T3' && p.id === 9));
  assert.equal(C.assignSeat(dt, left, rand).table, 'T3'); }
// The old even spread, rebuilt for the balance tests below.
players = []; for (let i = 0; i < 20; i++) players.push({ id: i, table: ['T1', 'T2', 'T3'][i % 3], seat: Math.floor(i / 3) + 1 });
// Balance advice when a table is 2 short.
players = players.filter((p) => !(p.table === 'T1' && p.seat !== players.find((x) => x.table === 'T1').seat)).slice(0); // T1 keeps one player
let adv = C.floorAdvice(tables, players, { threshold: 2 });
assert.equal(adv[0].kind, 'break', 'with 14 players, T3 should break (18 seats left)');
assert.equal(C.floorAdvice(tables, players, { threshold: 2, regOpen: true })[0].kind, 'break', 'registration open: combine too, while a seat stays free');
// 4 / 4 on two 9-seat tables with registration open → combine T3 into T5 (8 ≤ 9 − 1); 5 / 4 → keep both (9 would fill T5).
{ const two = [{ name: 'T5', seats: 9, open: true }, { name: 'T3', seats: 9, open: true }, { name: 'T2', seats: 9, open: true }];
  const mk = (a, b) => [...Array.from({ length: a }, (_, i) => ({ id: i, table: 'T5', seat: i + 1 })), ...Array.from({ length: b }, (_, i) => ({ id: 100 + i, table: 'T3', seat: i + 1 }))];
  const c = C.floorAdvice(two, mk(4, 4), { threshold: 2, regOpen: true })[0];
  assert.equal(c.kind, 'break'); assert.equal(c.table, 'T3'); assert.deepEqual(c.into, ['T5']); assert.equal(c.left, 8);
  assert.ok(!C.floorAlerts({ cfg: C.defaultConfig(), status: 'running', remaining: 8, paid: 1, advice: [c], events: [] }, C.clockAt(C.DEFAULT_LEVELS, {}, 0)).some((x) => x.kind === 'break'), 'no combine pop-up: the Floor decides');
  assert.match(C.floorAlerts({ cfg: { ...C.defaultConfig(), balance: { ...C.defaultConfig().balance, combinePrompts: true } }, status: 'running', remaining: 8, paid: 1, advice: [c], events: [] }, C.clockAt(C.DEFAULT_LEVELS, {}, 0)).find((x) => x.kind === 'break').title, /8 players left · combine T3 into T5/);
  assert.ok(!C.floorAdvice(two, mk(5, 4), { threshold: 2, regOpen: true }).some((x) => x.kind === 'break'));
  assert.equal(C.floorAdvice(two, mk(5, 4), { threshold: 2, regOpen: false })[0].kind, 'final', 'registration closed: 9 players = final table');
  const mv = C.breakPlan(two, mk(4, 4), 'T3'); assert.ok(mv.every((m) => m.table === 'T5')); assert.deepEqual(mv.map((m) => m.seat).sort((a, b) => a - b), [5, 6, 7, 9]); }
const moves = C.breakPlan(tables, players, 'T3', rand);
assert.equal(moves.length, players.filter((p) => p.table === 'T3').length);
const after = players.map((p) => { const m = moves.find((x) => x.id === p.id); return m ? { ...p, table: m.table, seat: m.seat } : p; });
assert.ok(after.every((p) => p.table !== 'T3')); assert.equal(new Set(after.map((p) => p.table + p.seat)).size, after.length);
const four = [{ id: 1, table: 'T1', seat: 1 }, { id: 2, table: 'T2', seat: 1 }, { id: 3, table: 'T2', seat: 2 }, { id: 4, table: 'T2', seat: 3 }, ...Array.from({ length: 16 }, (_, i) => ({ id: 10 + i, table: 'T3', seat: (i % 9) + 1 })).slice(0, 9), ...Array.from({ length: 8 }, (_, i) => ({ id: 30 + i, table: 'T1', seat: i + 2 }))];
adv = C.floorAdvice(tables, four, { threshold: 2 });
assert.equal(adv[0].kind, 'balance'); assert.equal(adv[0].from, 'T1'); assert.equal(adv[0].to, 'T2');
// Final table.
const nine = Array.from({ length: 9 }, (_, i) => ({ id: i, table: i < 5 ? 'T1' : 'T2', seat: (i % 5) + 1 }));
adv = C.floorAdvice(tables.slice(0, 2), nine, { finalSize: 9 }); assert.equal(adv[0].kind, 'final'); assert.equal(adv[0].table, 'T1');
const fp = C.finalPlan(tables, nine, 'T1', rand); assert.equal(new Set(fp.map((m) => m.seat)).size, 9); assert.ok(fp.every((m) => m.table === 'T1'));

// Points.
assert.equal(C.pointsFor({ type: 'formula', mult: 10 }, 100, 1), 100);
assert.equal(C.pointsFor({ type: 'formula', mult: 10 }, 100, 4), 50);
assert.equal(C.pointsFor({ type: 'formula', mult: 10, itmOnly: true }, 100, 20, 15), 0);
assert.equal(C.pointsFor({ type: 'table', table: [100, 60, 40] }, 50, 2), 60);

// Config cleaning and the payout list.
const c = C.cleanConfig({ ...C.defaultConfig(), itm: { template: 'p15' }, prize: { mode: 'guaranteed', guarantee: 10000, unit: 100 } });
const pl = C.payoutList(c, 30, 10000); assert.equal(pl.places, 4); assert.equal(pl.rows.reduce((s, r) => s + r.amount, 0), 10000);
assert.throws(() => C.cleanConfig({ tables: [{ name: 'A' }, { name: 'a' }] }), /Two tables/);
// BB ante: same as the BB / off / typed by hand (old configs without anteMode stay as typed).
{ const lv = [{ type: 'level', sb: 100, bb: 200, ante: 0, minutes: 15 }, { type: 'break', minutes: 10 }, { type: 'level', sb: 200, bb: 400, ante: 100, minutes: 15 }];
  assert.deepEqual(C.cleanConfig({ levels: lv, anteMode: 'bb' }).levels.map((l) => l.ante), [200, 0, 400]);
  assert.deepEqual(C.cleanConfig({ levels: lv, anteMode: 'off' }).levels.map((l) => l.ante), [0, 0, 0]);
  assert.deepEqual(C.cleanConfig({ levels: lv }).levels.map((l) => l.ante), [0, 0, 100]);
  assert.equal(C.cleanConfig({ levels: lv }).anteMode, 'manual'); assert.equal(C.defaultConfig().anteMode, 'bb'); }
assert.equal(C.cleanConfig({ payoutOverride: [{ amount: 5000 }, { amount: 2000, note: 'Ticket' }] }).payoutOverride.length, 2);
assert.equal(C.parseLevels('Level,SB,BB,Ante,Duration,Type\n1,100,200,200,20,Level\n,,,,10,Break').length, 2);
assert.throws(() => C.parseLevels('1,100,200,0,,Level'), /duration/);
assert.equal(C.mmss(15 * 60000), '15:00'); assert.equal(C.mmss(130 * 60000), '2:10:00'); assert.equal(C.ordinal(22), '22nd');
// Excel template import (rows as the browser reader returns them: strings).
const wbk = {
  Tournament: [['Field', 'Value'], ['Tournament name', 'Sunday Deepstack'], ['Day', '46363'], ['Buy-in prize pool', '1,000'], ['Buy-in reg. fee', '200'], ['Rebuy allowed', 'No'],
    ['Late registration until', 'Level 3'], ['Prize pool type', 'Guaranteed'], ['Guaranteed prize pool', '20000'], ['Staff / Service fee %', '10%'], ['ITM template', '12%'], ['Unknown row', 'x']],
  'Blind Structure': [['Level', 'SB', 'BB', 'BB Ante', 'Minutes', 'Type', 'Chip race'], ['1', '100', '200', '200', '20', 'Level'], ['2', '200', '400', '400', '20', 'Level'], ['', '', '', '', '10', 'Break', '25'], ['3', '300', '600', '600', '20', 'Level']],
  'Ticket Prizes': [['From place', 'To place', 'Value', 'Label'], ['1', '3', '1200', 'Ticket']],
};
const im = C.importWorkbook(wbk, C.defaultConfig());
assert.equal(im.name, 'Sunday Deepstack'); assert.equal(im.day, '2026-12-07');
assert.equal(im.config.buyin.contrib, 1000); assert.equal(im.config.rebuy.enabled, false); assert.equal(im.config.prize.mode, 'guaranteed');
assert.equal(im.config.prize.servicePct, 10); assert.equal(im.config.itm.template, 'p12'); assert.equal(im.config.levels.length, 4);
assert.equal(im.config.lateRegIdx, 3, 'Level 3 is the 4th row (after the break)'); assert.equal(im.config.levels[2].chipRace, '25'); assert.equal(im.config.prize.tickets[0].to, 3);
assert.equal(C.importWorkbook({ Tournament: [['Late registration until', 'Break 1']], 'Blind Structure': wbk['Blind Structure'] }).config.lateRegIdx, 2);
assert.throws(() => C.importWorkbook({ Tournament: [['Prize pool type', 'Free money']] }), /Prize pool type/);
assert.throws(() => C.importWorkbook({ Tournament: [['Late registration until', 'Level 99']] }), /no Level 99/);
assert.throws(() => C.importWorkbook({ 'Blind Structure': [['Level', 'SB', 'BB', 'Ante', 'Minutes'], ['1', '100', 'x', '0', '20']] }), /row 2/);
assert.throws(() => C.importWorkbook({ Sheet1: [['a']] }), /No Tournament/);
// Hand-for-hand: −2 min a hand, paused, rolls into the next level.
let hk = C.clockAction(L, { idx: 0 }, 'pause', t0); hk = C.clockAction(L, hk, 'hand', t0, 120);
assert.equal(C.clockAt(L, hk, t0 + 999999).remaining, 13 * 60000); assert.equal(hk.running, false);
hk = C.clockAction(L, { idx: 0, remaining: 60000 }, 'hand', t0, 120); assert.equal(C.clockAt(L, hk, t0).idx, 1); assert.equal(C.clockAt(L, hk, t0).remaining, 14 * 60000);
// Guaranteed table: must add up; checks.
const gc = C.cleanConfig({ buyin: { contrib: 1000, fee: 200, stack: 1 }, itm: { template: 'p10' }, prize: { mode: 'guaranteed', guarantee: 10000, gtdTable: [{ amount: 5000 }, { amount: 3000 }, { amount: 2000 }] } });
assert.equal(C.gtdCheck(gc).errors.length, 0);
assert.equal(C.payoutList(gc, 5, 10000).gtd, true); assert.equal(C.payoutList(gc, 5, 10000).rows[0].amount, 5000);
assert.equal(C.payoutList(gc, 30, 30000).gtd, undefined, 'bigger pool: template');
assert.throws(() => C.cleanConfig({ ...gc, prize: { ...gc.prize, gtdTable: [{ amount: 5000 }, { amount: 4000 }] } }), /short by ₱1,000/);
assert.ok(C.gtdCheck({ ...gc, prize: { ...gc.prize, gtdTable: [{ amount: 3000 }, { amount: 7000 }] } }).warnings.some((w) => /2nd place gets more/.test(w)));
assert.equal(C.gtdFromTemplate(gc).reduce((a, r) => a + r.amount, 0), 10000);
// Guarantee broken: ITM split, but no place under its guaranteed amount and new places at least the guaranteed minimum.
const gb = C.cleanConfig({ buyin: { contrib: 1000, fee: 0, stack: 1 }, itm: { template: 'p10' }, prize: { mode: 'guaranteed', guarantee: 10000, unit: 100, gtdTable: [{ amount: 6000 }, { amount: 4000 }] } });
const atG = C.payoutList(gb, 10, 10000); assert.equal(atG.gtd, true);
const br = C.payoutList(gb, 40, 40000); assert.equal(br.brokenGtd, true); assert.equal(br.places, 4);
assert.equal(br.rows.reduce((a, r) => a + r.amount, 0), 40000); assert.ok(br.rows[0].amount >= 6000 && br.rows[1].amount >= 4000 && br.rows[3].amount >= 4000, JSON.stringify(br.rows));
const br2 = C.payoutList(gb, 12, 12000); assert.equal(br2.places, 2, '12 entries: 2 places (2nd at least ₱4,000)'); assert.equal(br2.rows[1].amount >= 4000, true);
// Guarantee broken with no table typed: the ITM split of the guarantee is the floor.
{ const ga = C.cleanConfig({ buyin: { contrib: 1000, fee: 200, stack: 1 }, itm: { template: 'p10' }, prize: { mode: 'guaranteed', guarantee: 50000, unit: 100 } });
  const at = C.payoutList(ga, 50, 50000), up = C.payoutList(ga, 60, 60000);
  const one = C.payoutList(ga, 51, 51000); assert.equal(one.places, 5, '6th place opens only when it can get the guaranteed minimum');
  at.rows.forEach((r, i) => assert.ok(one.rows[i].amount >= r.amount));
  assert.equal(at.places, 5); assert.equal(up.brokenGtd, true); assert.equal(up.places, 6);
  assert.equal(up.rows.reduce((a, r) => a + r.amount, 0), 60000);
  at.rows.forEach((r, i) => assert.ok(up.rows[i].amount >= r.amount, `place ${i + 1}: ${up.rows[i].amount} < ${r.amount}`));
  assert.ok(up.rows[5].amount >= at.rows[4].amount, 'new place at least the guaranteed minimum');
  const big = C.payoutList(ga, 120, 120000); assert.equal(big.places, 12); at.rows.forEach((r, i) => assert.ok(big.rows[i].amount >= r.amount)); }
assert.deepEqual(C.keepFloors([5000, 3000, 2000], [4000, 4000, 1000], 100), [4500, 4000, 1500]);
// Blinds in steps of 100, never negative.
{ const bad = (lv) => C.cleanConfig({ ...C.defaultConfig(), levels: lv });
  assert.throws(() => bad([{ type: 'level', sb: 100, bb: 250, ante: 0, minutes: 15 }]), /Level 1: BB 250 — blinds and ante go in steps of 100/);
  assert.throws(() => bad([{ type: 'level', sb: 100, bb: 200, ante: 0, minutes: 15 }, { type: 'break', minutes: 10 }, { type: 'level', sb: -100, bb: 200, ante: 0, minutes: 15 }]), /Level 2: SB cannot be negative/);
  assert.throws(() => bad([{ type: 'level', sb: 100, bb: 200, ante: 50, minutes: 15 }]), /BB ante 50/);
  assert.equal(bad([{ type: 'level', sb: 0, bb: 100, ante: 0, minutes: 15 }]).levels[0].bb, 100);
  assert.doesNotThrow(() => C.cleanConfig(C.defaultConfig())); }
// Seat order 5 7 3 9 1 4 6 8 2; the 10th buy-in starts T3 → split 4 players from the next big blind → 5 / 5.
{ const dt = C.defaultConfig().tables, ps = [];
  for (let i = 0; i < 10; i++) { const s = C.assignSeat(dt, ps); ps.push({ id: i, ...s }); }
  assert.deepEqual(ps.slice(0, 9).map((p) => p.seat), [5, 7, 3, 9, 1, 4, 6, 8, 2]);
  assert.deepEqual([ps[9].table, ps[9].seat], ['T3', 5]);
  const adv = C.floorAdvice(dt, ps, { threshold: 2, regOpen: true })[0];
  assert.equal(adv.kind, 'balance'); assert.equal(adv.from, 'T5'); assert.equal(adv.to, 'T3'); assert.equal(adv.count, 4); assert.deepEqual(adv.seats, [7, 3, 9, 1]); assert.deepEqual(adv.after, [5, 5]);
  const al = C.floorAlerts({ cfg: C.defaultConfig(), status: 'running', remaining: 10, paid: 1, advice: [adv], events: [] }, C.clockAt(C.DEFAULT_LEVELS, {}, 0)).find((a) => a.kind === 'balance');
  assert.match(al.title, /Split T5 → T3 · 5 \/ 5/);
  assert.deepEqual(C.nextFromBB(ps.filter((p) => p.table === 'T5'), 8, 4).map((p) => p.seat), [8, 9, 1, 2]);
  // Two more buy-ins before the split (9 / 3): move 3 → 6 / 6.
  for (let i = 10; i < 12; i++) { const s = C.assignSeat(dt, ps); ps.push({ id: i, ...s }); }
  const a2 = C.floorAdvice(dt, ps, { threshold: 2, regOpen: true })[0]; assert.equal(a2.count, 3); assert.deepEqual(a2.after, [6, 6]); }
console.log('PASS tournament core: ITM templates, payouts, ties, prize pool, clock, late reg, seating, balance/break/final, points, config, Excel import');

// Countdown before Level 1: STARTS IN, then Level 1 in full by itself; pause / +time / skip.
{ const L = C.DEFAULT_LEVELS, l1 = L[0].minutes * 60000;
  let c = C.clockAction(L, {}, 'countdown', 1000, 5);
  let at = C.clockAt(L, c, 1000 + 60000); assert.ok(at.pre && at.running && at.started); assert.equal(at.remaining, 4 * 60000); assert.equal(C.clockLabel(L, at), 'Starts in');
  assert.equal(C.regOpen(L, { lateRegIdx: -1 }, at), true); assert.equal(C.lateRegLeft(L, { lateRegIdx: -1 }, at), 4 * 60000);
  at = C.clockAt(L, c, 1000 + 5 * 60000 + 1000); assert.ok(!at.pre); assert.equal(at.idx, 0); assert.equal(at.remaining, l1 - 1000);
  c = C.clockAction(L, c, 'pause', 1000 + 120000); at = C.clockAt(L, c, 999999999); assert.ok(at.pre && !at.running); assert.equal(at.remaining, 3 * 60000);
  c = C.clockAction(L, c, 'add', 5000, 60); assert.equal(C.clockAt(L, c, 5000).remaining, 4 * 60000);
  c = C.clockAction(L, c, 'start', 10000); assert.equal(C.clockAt(L, c, 10000 + 4 * 60000 + l1 - 1).idx, 0); assert.equal(C.clockAt(L, c, 10000 + 4 * 60000 + l1 + 1).idx, 1);
  c = C.clockAction(L, c, 'next', 20000); at = C.clockAt(L, c, 20000); assert.ok(!at.pre); assert.equal(at.idx, 0); assert.equal(at.remaining, l1);
  assert.throws(() => C.clockAction(L, c, 'countdown', 30000, 5), /already started/); }

assert.equal(C.cleanConfig({ preMinutes: 5 }).preMinutes, 5); assert.equal(C.cleanConfig({ preMinutes: -3 }).preMinutes, 0); assert.equal(C.cleanConfig({}).preMinutes, 0);

// Late-registration hold: the clock pauses by itself 1 minute before late reg ends, until Resume.
{ const L = [{ type: 'level', sb: 100, bb: 200, ante: 200, minutes: 20 }, { type: 'break', minutes: 10 }, { type: 'level', sb: 1000, bb: 1500, ante: 1500, minutes: 20 }];
  const t0 = 1e9; let c = { ...C.clockAction(L, { idx: 0, holdIdx: 1 }, 'start', t0), holdIdx: 1 };
  let at = C.clockAt(L, c, t0 + 28 * 60000); assert.ok(!at.hold && at.running && at.idx === 1);
  at = C.clockAt(L, c, t0 + 29 * 60000 + 5000); assert.ok(at.hold && !at.running); assert.equal(at.idx, 1); assert.equal(at.remaining, 60000);
  assert.ok(C.clockAt(L, c, t0 + 999 * 60000).hold, 'stays paused');
  assert.ok(C.regOpen(L, { lateRegIdx: 1 }, at), 'registration still open during the hold');
  c = C.clockAction(L, c, 'start', t0 + 40 * 60000); assert.equal(c.holdOk, 1);
  at = C.clockAt(L, c, t0 + 40 * 60000 + 30000); assert.ok(at.running && !at.hold); assert.equal(at.remaining, 30000);
  at = C.clockAt(L, c, t0 + 41 * 60000 + 1000); assert.equal(at.idx, 2); assert.equal(C.regOpen(L, { lateRegIdx: 1 }, at), false);
  // no hold when late registration is off, or jumping past it
  assert.ok(!C.clockAt(L, C.clockAction(L, { idx: 0, holdIdx: -1 }, 'start', t0), t0 + 29.5 * 60000).hold);
  assert.ok(!C.clockAt(L, C.clockAction(L, { idx: 0, holdIdx: 1 }, 'goto', t0, 2), t0).hold);
  assert.equal(C.floorAlerts({ cfg: { ...C.defaultConfig(), levels: L, lateRegIdx: 1 }, status: 'running', remaining: 9, paid: 1, advice: [], events: [] }, C.clockAt(L, { ...C.clockAction(L, { idx: 0 }, 'start', t0), holdIdx: 1 }, t0 + 29.5 * 60000)).filter((a) => a.kind === 'hold').length, 1); }
console.log('hold ok');
// Template: Gadgets Tournaments
{ const g = C.templateConfig('gadgets');
  assert.deepEqual([g.buyin.contrib, g.buyin.fee, g.buyin.stack], [1000, 200, 15000]);
  assert.deepEqual([g.rebuy.contrib, g.rebuy.stack, g.addon.contrib, g.addon.stack, g.addon.doubleContrib], [1000, 15000, 600, 15000, 1000]);
  assert.equal(C.itemLabel(g.levels, g.lateRegIdx), 'Break 2'); assert.equal(C.addonBreak(g), g.lateRegIdx);
  assert.equal(g.levels[g.lateRegIdx + 1].bb, 1500); assert.equal(g.levels.filter((l) => l.type !== 'break').length, 27);
  assert.equal(g.levels.reduce((a, l) => a + l.minutes, 0), 6 * 20 + 10 + 3 * 20 + 10 + 6 * 20 + 10 + 8 * 15 + 10 + 4 * 15);
  assert.equal(C.cleanConfig({ ...g, addon: { ...g.addon, doubleContrib: '' } }).addon.doubleContrib, null);
  assert.equal(C.templateConfig('nope'), null); }
// Template: SuperSunday 100K GTD
{ const s = C.templateConfig('supersunday');
  assert.deepEqual([s.buyin.contrib, s.buyin.fee, s.buyin.stack, s.rebuy.contrib, s.rebuy.fee, s.rebuy.stack], [800, 200, 20000, 800, 200, 20000]);
  assert.deepEqual([s.addon.contrib, s.addon.fee, s.addon.stack, s.addon.doubleContrib, s.addon.doubleFee], [600, 0, 20000, 1000, 0]);
  assert.equal(C.itemLabel(s.levels, s.lateRegIdx), 'Break 2'); assert.equal(C.addonBreak(s), s.lateRegIdx);
  assert.equal(s.levels[s.lateRegIdx - 1].bb, 2000); assert.equal(s.levels[s.lateRegIdx + 1].bb, 3000);
  assert.equal(s.levels.filter((l) => l.type !== 'break').length, 34); assert.equal(s.levels.filter((l) => l.type === 'break').length, 5);
  assert.equal(s.levels.slice(0, s.lateRegIdx + 1).reduce((a, l) => a + l.minutes, 0), 240, 'Break 2 ends 4 h after 13:00 = 17:00');
  assert.equal(s.itm.template, 'p12'); assert.equal(s.prize.servicePct, 5); assert.equal(s.prize.mode, 'guaranteed'); assert.equal(s.prize.guarantee, 100000);
  assert.equal(s.prize.gtdTable[0].amount, 50000); assert.equal(s.prize.gtdTable.reduce((a, r) => a + r.amount, 0), 100000);
  assert.equal(C.gtdCheck(s).errors.length, 0); assert.equal(s.startTime, '13:00');
  assert.equal(C.payoutList(s, 40, C.prizePool(s.prize, 60000).pool).rows[0].amount, 50000, 'short field: champion still ₱50,000');
  const big = C.payoutList(s, 150, C.prizePool(s.prize, 180000).pool);
  assert.equal(big.places, 18); assert.ok(big.rows[0].amount >= 50000 && big.rows[17].amount >= 1300); }
console.log('template ok');

// Guarantee broken: the entries decide the paid places (ITM 7%); places past the table first, at least addMin; rest by ITM.
{ const g = C.templateConfig('gadgets');
  assert.equal(g.prize.servicePct, 5); assert.equal(g.itm.template, 'p7'); assert.equal(g.prize.addMin, 1500);
  const cfg = C.cleanConfig({ ...g, prize: { ...g.prize, mode: 'guaranteed', guarantee: 78940, tickets: [{ from: 1, to: 1, value: 32990 }, { from: 2, to: 2, value: 17990 }, { from: 3, to: 4, value: 9490 }, { from: 5, to: 6, value: 4490 }], gtdTable: [1, 2, 3, 4, 5, 6].map(() => ({ amount: 0, note: '' })) } });
  assert.equal(C.payoutList(cfg, 75, C.prizePool(cfg.prize, 90000).pool).places, 6, '75 entries: 7% = 6 places, extra goes to the top 6');
  const p1 = C.payoutList(cfg, 90, C.prizePool(cfg.prize, 100000).pool); assert.equal(p1.places, 7); assert.ok(p1.rows[6].amount >= 1500);
  const p2 = C.payoutList(cfg, 110, C.prizePool(cfg.prize, 125000).pool); assert.equal(p2.places, 8); assert.ok(p2.rows[7].amount >= 1500 && p2.rows[6].amount > p2.rows[7].amount);
  assert.equal(p2.rows.reduce((a, r) => a + r.amount, 0) + 78940, C.prizePool(cfg.prize, 125000).pool); }
console.log('gtd added places ok');

{ // Non-cash prizes: tournament tickets and items, shown as '₱2,000 + name', several for one place add up.
  const base = { ...C.defaultConfig(), itm: { template: 'p10' } };
  const cfg = C.cleanConfig({ ...base, prize: { ...base.prize, mode: 'guaranteed', guarantee: 15000, gtdTable: [2000, 1000, 500, 500, 0].map((amount) => ({ amount, note: '' })),
    tickets: [{ kind: 'ticket', tourney_id: 14, from: 1, to: 5, value: 1200, note: 'Christmas Gift Tournament Ticket' }, { kind: 'item', from: 1, to: 1, value: 5000, note: 'AirPods + case' }] } });
  const p = C.payoutList(cfg, 20, 15000);
  assert.equal(C.prizeText(p.rows[0].amount, p.rows[0].note), '₱2,000 + Christmas Gift Tournament Ticket + AirPods + case');
  assert.equal(C.prizeText(p.rows[4].amount, p.rows[4].note), 'Christmas Gift Tournament Ticket');
  assert.equal(p.rows[0].ticket, 1200, 'the item is no ticket'); assert.equal(p.rows[0].prizes.length, 2); assert.equal(p.rows[0].prizes[0].tourney_id, 14);
  assert.equal(p.tickets, 11000); assert.equal(p.cash, 4000);
  // Saved before 'kind': gadgets are items, tickets stay tickets.
  assert.equal(C.prizeKind({ value: 32990, note: 'iPad Air 11"' }), 'item'); assert.equal(C.prizeKind({ value: 1200, note: 'Christmas Gift Tournament' }), 'ticket'); assert.equal(C.prizeKind({ value: 1200, note: '' }), 'ticket');
  assert.equal(C.prizeText(0, ''), '₱0');
  console.log('non-cash prizes ok');
}
