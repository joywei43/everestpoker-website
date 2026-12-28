// Pulls the tip functions out of cage/index.html and checks the tip policy (Geraldine, 16 Dec 2026).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const src = readFileSync(process.argv[2] || new URL('./index.html', import.meta.url), 'utf8');
// One top-level definition starting at `start`: to its matching closing brace, or to the end of the line for a one-liner.
function take(start) {
  const i = src.indexOf(start); if (i < 0) throw new Error('missing ' + start);
  let depth = 0, j = i, seen = false;
  for (; j < src.length; j++) { const c = src[j]; if (c === '{' || c === '(' || c === '[') { depth++; seen = true; } else if (c === '}' || c === ')' || c === ']') depth--; else if (depth === 0 && (c === ';' || (c === '\n' && seen))) break; }
  return src.slice(i, j + 1);
}
const names = ['const DEFAULT_TIP_STAFF=', 'const DEFAULT_TIP_FIX=', 'function tipStaffAt(', 'function tipFix(', 'const roleMembers=', 'const offOn=', 'const absentOn=', 'const actingOn=', 'const onShift=', "const FUND=", 'function tipTo(', 'const tipPolicyFrom=', 'const SHARE_ON_DAY_OFF=', 'const groupOn=', 'const SHARE_TAG=', 'const TIP_SHARE_FIX=', 'function tipToPolicy(', 'function tipPeople(', 'function dealerRole(', 'const DEFAULT_TIP_SPLIT=', 'const tipSplit=', 'function tipAlloc(', 'function heldAfter(', 'function tipsHeldCsv(', 'function closeInfoOf('];
const onRoster = "const onRoster=(n,day)=>{const ts=day?tipStaffAt(day):tipStaff();return [...ts.pool,...ts.personal].some(([,x])=>x.includes(n))};";
const code = `let SET={};const liveEntries=()=>[];const S={shifts:{}};const settings=()=>SET;const round2=x=>Math.round(x*100)/100;const num=x=>+String(x||0).replace(/,/g,'')||0;const tipStaff=()=>tipStaffAt('9999');
${names.map(take).join('\n')}\n${onRoster}
return {S,setSettings:(x)=>{SET=x},tipTo,tipAlloc:(...a)=>Object.fromEntries(Object.entries(tipAlloc(...a)).map(([k,v])=>[k.replace(SHARE_TAG,''),v])),tipAllocRaw:tipAlloc,heldAfter,tipsHeldCsv};`;
const T = new Function(code)();
T.setSettings({ tipStaff: { pool: [['Senior Dealer', ['Wilmer', 'Lhen', 'Mhaiy']], ['Dealer', ['Naj']]], personal: [['Floor Manager', ['Cey']], ['Administration Manager', ['Phoebe']], ['Cage', ['Jhianna', 'Cay']], ['Service (FnB)', ['Shout', 'Oliver', 'Regene']]] },
  tipSplit: [['Dealers', 55], ['MGM', 10], ['Consultant', 10], ['Floor', 7], ['Supervisor', 4], ['Cage', 4], ['Service', 6], ['Employee incentive', 4]],
  tipPeople: { Dealers: ['Wilmer', 'Lhen', 'Mhaiy', 'Naj'], MGM: ['Owner'], Consultant: ['Geraldine'], Floor: ['Cey'], Supervisor: ['Phoebe'], Cage: ['Cashier'], Service: ['FnB Service'], 'Employee incentive': ['Incentive fund'] } });
const D = '2026-12-20', OLD = '2026-12-10', F = 'Incentive fund';
const sum = (legs) => Object.fromEntries(legs.reduce((m, [n, v]) => m.set(n, (m.get(n) || 0) + v), new Map()));

// 1. Floor: Cey works → Cey. Cey off → fund. Cey off, Wilmer acting Floor → Wilmer takes her 7%.
assert.deepEqual(T.tipTo('Cey', 700, D), [['Cey', 700]]);
T.S.shifts[D] = { off: ['Cey'] }; assert.deepEqual(T.tipTo('Cey', 700, D), [[F, 700]]);
T.S.shifts[D] = { off: ['Cey'], acting: { Wilmer: 'Floor Manager' } }; assert.deepEqual(T.tipTo('Cey', 700, D), [['Wilmer', 700]]);
// Two Floors on duty: Cey keeps hers, Wilmer gets the same from the fund.
T.S.shifts[D] = { acting: { Wilmer: 'Floor Manager' } }; assert.deepEqual(sum(T.tipTo('Cey', 700, D)), { Cey: 700, Wilmer: 700, [F]: -700 });
// Acting but absent: nothing for him.
T.S.shifts[D] = { off: ['Cey'], absent: ['Wilmer'], acting: { Wilmer: 'Floor Manager' } }; assert.deepEqual(T.tipTo('Cey', 700, D), [[F, 700]]);

// 3. Service and Cage share with everyone, day off included; absent left out.
T.S.shifts[D] = { off: ['Shout'], absent: ['Regene'] };
assert.deepEqual(sum(T.tipTo('FnB Service', 600, D)), { Shout: 300, Oliver: 300 });
T.S.shifts[D] = { off: ['Cay'] }; assert.deepEqual(sum(T.tipTo('Cashier', 400, D)), { Jhianna: 200, Cay: 200 });
T.S.shifts[D] = { absent: ['Cay', 'Jhianna'] }; assert.deepEqual(T.tipTo('Cashier', 400, D), [[F, 400]]);
// Personal line for a Service person on a day off still goes to them; absent → fund.
T.S.shifts[D] = { off: ['Oliver'] }; assert.deepEqual(T.tipTo('Oliver', 100, D), [['Oliver', 100]]);
T.S.shifts[D] = { absent: ['Oliver'] }; assert.deepEqual(T.tipTo('Oliver', 100, D), [[F, 100]]);
// 1. Others on a day off or absent → fund (Phoebe, a dealer).
T.S.shifts[D] = { off: ['Phoebe'], absent: ['Naj'] }; assert.deepEqual(T.tipTo('Phoebe', 400, D), [[F, 400]]); assert.deepEqual(T.tipTo('Naj', 50, D), [[F, 50]]);
// Days before the policy keep the old rule (Service off → left out).
T.S.shifts[OLD] = { off: ['Shout'] }; assert.deepEqual(sum(T.tipTo('FnB Service', 600, OLD)), { Oliver: 300, Regene: 300 });

// 2. Tournament day: 10,000 dealer tips, 45% to the roles, 55% shared equally by the 4 dealers on duty (Naj had 0).
const dealers = [{ n: 'Wilmer', a: '6000' }, { n: 'Lhen', a: '3000' }, { n: 'Mhaiy', a: '1000' }, { n: 'Naj', a: '0' }, { n: 'Ysay', a: '' }];
let al = T.tipAlloc(dealers, [], true);
assert.deepEqual([al.Wilmer, al.Lhen, al.Mhaiy, al.Naj, al.Ysay], [1375, 1375, 1375, 1375, undefined]);
assert.deepEqual([al.Owner, al.Geraldine, al.Cey, al.Phoebe, al.Cashier, al['FnB Service'], al[F]], [1000, 1000, 700, 400, 400, 600, 400]);
assert.equal(Object.values(al).reduce((s, v) => s + v, 0), 10000, 'every chip handed out');
// Centavos are kept at close (no rounding up until the Monday payout): 1,234 of dealer tips.
al = T.tipAlloc([{ n: 'Wilmer', a: '1234' }], [], false);
assert.deepEqual([al.Wilmer, al['FnB Service'], al.Cey, al.Cashier], [678.7, 74.04, 86.38, 49.36]);
assert.equal(Math.round(Object.values(al).reduce((s, v) => s + v, 0) * 100) / 100, 1234, 'still every chip');
// Pending per person after the close: held before + today (Cashier group split in centavos, Cay off still shares).
T.S.shifts[D] = { off: ['Cay'] };
const h = T.heldAfter({ Jhianna: 100.5, Owner: 50 }, { Cashier: 49.37, Cey: 10 }, D);
assert.deepEqual(h.Jhianna, { before: 100.5, today: 24.68, held: 125.18 }); assert.deepEqual(h.Cay, { before: 0, today: 24.69, held: 24.69 });
assert.deepEqual(h.Owner, { before: 50, today: 0, held: 50 }); assert.equal(h.Cey.held, 10);
const csv = T.tipsHeldCsv({ day: D, closeInfo: { tipsHeld: h } }).split('\r\n');
assert.equal(csv[0], 'Business day,Name,Held before,Earned today,Held after close'); assert.ok(csv.includes(D + ',Jhianna,100.50,24.68,125.18')); assert.equal(csv.at(-1), D + ',Total,,,209.87');
// Normal day: each dealer keeps 55% of their own.
al = T.tipAlloc(dealers, [], false); assert.deepEqual([al.Wilmer, al.Lhen, al.Mhaiy, al.Naj], [3300, 1650, 550, undefined]);
// Live roster (29 Nov): the Cashier line is split among 'Admin Staff (Receptionist)' — still Cage tips, so a day off keeps the share.
T.setSettings({ tipStaff: { pool: [['Senior Dealer', ['Wilmer', 'Lhen', 'Mhaiy']], ['Dealer', ['Ysay', 'Naj']]], personal: [['Floor Manager', ['Cey']], ['Administration Manager', ['Phoebe']], ['Admin Staff (Receptionist)', ['Jhianna', 'Cay', 'JD']], ['Head of FnB', ['Oliver']], ['Service (FnB)', ['Shout', 'Regene']]] },
  tipFix: { alias: {}, group: { Cashier: 'Admin Staff (Receptionist)', Cage: 'Admin Staff (Receptionist)', 'FnB Service': 'Service (FnB)+Head of FnB', 'Floor supervisor': 'Floor Manager' } } });
T.S.shifts[D] = { off: ['Cay'], absent: ['JD'] }; assert.deepEqual(sum(T.tipTo('Cashier', 400, D)), { Jhianna: 200, Cay: 200 });
T.S.shifts[D] = { off: ['Oliver'] }; assert.deepEqual(sum(T.tipTo('FnB Service', 300, D)), { Shout: 100, Regene: 100, Oliver: 100 });
T.S.shifts[D] = { off: ['Phoebe'] }; assert.deepEqual(T.tipTo('Phoebe', 400, D), [[F, 400]], 'Admin Manager: day off → fund');

// Geraldine 19 Dec: each Service / Cage person has a 2% share, lost on a day off (→ Incentive); department tips still shared with day-off staff.
T.setSettings({ tipStaff: { pool: [['Senior Dealer', ['Wilmer', 'Lhen', 'Mhaiy']], ['Dealer', ['Naj']]], personal: [['Floor Manager', ['Cey']], ['Administration Manager', ['Phoebe']], ['Cage', ['Jhianna', 'Cay']], ['Receptionist', ['JD']], ['Head of FnB', ['Oliver']], ['Service (FnB)', ['Shout', 'Regene']]] },
  tipFix: { alias: {}, group: { Cashier: 'Cage', 'FnB Service': 'Service (FnB)+Head of FnB' } },
  tipSplit: [['Dealers', 55], ['MGM', 10], ['Consultant', 10], ['Floor', 7], ['Supervisor', 4], ['Cage', 4], ['Service', 6], ['Reception', 2], ['Employee incentive', 2]],
  tipPeople: { Dealers: ['Wilmer', 'Lhen', 'Mhaiy', 'Naj'], MGM: ['Owner'], Consultant: ['Geraldine'], Floor: ['Cey'], Supervisor: ['Phoebe'], Cage: ['Cay', 'Jhianna'], Service: ['Shout', 'Oliver', 'Regene'], Reception: ['JD'], 'Employee incentive': ['Incentive fund'] } });
{ const G = '2026-12-22', raw = T.tipAllocRaw([{ n: 'Mhaiy', a: '5000' }], [{ n: 'FnB Service', a: '900' }, { n: 'Cashier', a: '300' }], false);
  assert.equal(raw['Shout' + ' · share'], 100); assert.equal(raw['JD · share'], 100); assert.equal(raw['FnB Service'], 900); assert.equal(raw['Incentive fund'], 100);
  T.S.shifts[G] = { off: ['Regene', 'Cay', 'Phoebe'], absent: ['Shout'] };
  const got = {}; for (const [p, v] of Object.entries(raw)) for (const [n, x] of T.tipTo(p, v, G)) got[n] = Math.round(((got[n] || 0) + x) * 100) / 100;
  // Regene off: no 2% (100 → fund), still 1/2 of FnB 900 with Oliver (Shout absent gets nothing). Cay off: no 2%, still half the Cage tips.
  assert.deepEqual([got.Regene, got.Oliver, got.Shout, got.Cay, got.Jhianna, got.JD, got.Phoebe], [450, 550, undefined, 150, 250, 100, undefined]);
  assert.equal(got['Incentive fund'], 100 + 100 + 100 + 100 + 200, '2% + Regene, Shout, Cay shares + Phoebe 4%');
  assert.equal(Object.values(got).reduce((a, b) => a + b, 0), 6200, 'every chip handed out');
  // Acting Floor still takes the Floor share when Cey is off.
  // 18 Dec: the Cage 2% saved to Mary Anne (left) belongs to Cay; Cay off → Incentive fund, on duty → Cay.
  T.S.shifts['2026-12-18'] = { off: ['Cay'] }; assert.deepEqual(T.tipTo('Mary Anne · share', 91, '2026-12-18'), [['Incentive fund', 91]]);
  T.S.shifts['2026-12-18'] = {}; assert.deepEqual(T.tipTo('Mary Anne · share', 91, '2026-12-18'), [['Cay', 91]]);
  assert.deepEqual(T.tipTo('Mary Anne', 91, '2026-12-18'), [['Cay', 91]], 'close saved without the share mark');
  // A line split among a roster that still listed Mary Anne that day: her part goes to Cay.
  T.S.shifts['2026-12-18'] = {}; assert.deepEqual(T.tipTo('Mary Anne', 50, '2026-12-18').concat([]).map(r => r[0]), ['Cay']);
  T.S.shifts[G] = { off: ['Cey'], acting: { Wilmer: 'Floor Manager' } }; assert.deepEqual(T.tipTo('Cey · share', 350, G), [['Wilmer', 350]]);
}
console.log('PASS cage tips: day off, absent, acting Floor, two Floors, Service/Cage share on day off, tournament pooling, centavos kept, pending per person + CSV');

// Tip week: Sat–Fri up to 11 Dec, 12–20 Dec one week, then Mon–Sun.
{
  const addDay = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
  const tipWeek = new Function('addDay', take('const tipWeek=').replace('const tipWeek=', 'return '))(addDay);
  assert.deepEqual(tipWeek('2026-12-08'), ['2026-12-05', '2026-12-11']);
  assert.deepEqual(tipWeek('2026-12-12'), ['2026-12-12', '2026-12-20']); assert.deepEqual(tipWeek('2026-12-20'), ['2026-12-12', '2026-12-20']);
  assert.deepEqual(tipWeek('2026-12-21'), ['2026-12-21', '2026-12-27']); assert.deepEqual(tipWeek('2026-12-27'), ['2026-12-21', '2026-12-27']);
  assert.deepEqual(tipWeek('2027-01-01'), ['2026-12-28', '2027-01-03']);
  console.log('PASS cage tip week: Sat–Fri to 11 Dec, 12–20 Dec, then Mon–Sun');
}

// Tips per person count only unpaid days: up to 11 Dec all paid; a weekly payout after 17 Dec moves the line to the end of its period.
{
  let E = [], SET = {};
  const f = new Function('liveEntries', 'settings', [take("const TIP_PAID_BASE="), take('const weeklyPaid='), take('function tipsPaidThrough('), take('function tipCounts(')].join('\n') + '\nreturn {tipsPaidThrough,tipCounts};');
  const X = f(() => E, () => SET);
  const earn = (date) => ({ type: 'close_day', date }), week = (date, from, to) => ({ type: 'tip_pay', date, period: { from, to } }), one = (date) => ({ type: 'tip_pay', date });
  // The clearing of old tips (whatever day it was keyed) and every day up to 11 Dec are left out; 12 Dec on counts.
  E = [week('2026-12-14', '2026-12-05', '2026-12-13')];
  let t = X.tipsPaidThrough(); assert.equal(t, '2026-12-11');
  assert.equal(X.tipCounts(earn('2026-12-11'), t), false); assert.equal(X.tipCounts(earn('2026-12-12'), t), true);
  assert.equal(X.tipCounts(E[0], t), false, 'old clearing payout no longer comes off group lines');
  assert.equal(X.tipCounts(one('2026-12-18'), t), true, 'an advance paid this week still comes off the person');
  // 21 Dec payout for 12–20 Dec: those days and the payout drop out; 21 Dec on counts.
  E.push(week('2026-12-21', '2026-12-12', '2026-12-20')); t = X.tipsPaidThrough(); assert.equal(t, '2026-12-20');
  assert.equal(X.tipCounts(earn('2026-12-20'), t), false); assert.equal(X.tipCounts(earn('2026-12-21'), t), true);
  assert.equal(X.tipCounts(one('2026-12-18'), t), false); assert.equal(X.tipCounts(E[1], t), false);
  console.log('PASS cage tips held: only unpaid days count per person (paid through 11 Dec, then each weekly payout)');
}

// 12–17 Dec go by Geraldine's corrected sheet; anything beyond it that day goes to the Incentive fund.
{
  const f = new Function('round2', 'FUND', [take('const TIP_FIXED='), take('function tipFixedAdd(')].join('\n') + '\nreturn {TIP_FIXED,tipFixedAdd};')(x => Math.round(x * 100) / 100, 'Incentive fund');
  const got = {}; f.tipFixedAdd({ '2026-12-13': 10274, '2026-12-16': 2550 }, (n, v) => { got[n] = (got[n] || 0) + v; });
  assert.equal(got['Incentive fund'], 884 + 82); assert.equal(got.Oliver, 408 + 223); assert.equal(got.JD, 175 + 40);
  const days = { '2026-12-12': 5900, '2026-12-13': 10274, '2026-12-14': 13675, '2026-12-15': 8125, '2026-12-16': 2550, '2026-12-17': 3050 };
  const inc = { '2026-12-12': 197, '2026-12-13': 884, '2026-12-14': 846, '2026-12-15': 567, '2026-12-16': 82, '2026-12-17': 250 };
  for (const [d, t] of Object.entries(days)) assert.equal(Object.values(f.TIP_FIXED[d]).reduce((a, b) => a + b, 0) + inc[d], t, d);
  console.log('PASS cage tips 12–17 Dec: Geraldine corrected sheet, Incentive fund takes the rest');
}

// 18 Dec: JD's Reception 2% (₱91) from the Incentive fund, only while 18 Dec is unpaid.
{
  const f = new Function('FUND', [take('const TIP_DAY_MOVES='), take('function tipDayMovesAdd(')].join('\n') + '\nreturn tipDayMovesAdd;')('Incentive fund');
  const got = {}; f('2026-12-12', '2026-12-20', '2026-12-11', (n, v) => { got[n] = (got[n] || 0) + v; });
  assert.deepEqual(got, { 'Incentive fund': -91, JD: 91 });
  const none = {}; f('2026-12-12', '2026-12-20', '2026-12-20', (n, v) => { none[n] = v; }); assert.deepEqual(none, {}, 'paid days drop out');
  console.log('PASS cage tips 18 Dec: JD 2% from the Incentive fund');
}

// Tournament day, one TIP BOX (user, 24 Dec 2026): 4,875 on 22 Dec, four dealers on duty, Oliver and Cay off.
{ const G = '2026-12-22'; T.setSettings({ tipStaff: { pool: [['Senior Dealer', ['Wilmer', 'Lhen', 'Mhaiy']], ['Dealer', ['Naj']]], personal: [['Floor Manager', ['Cey']], ['Administration Manager', ['Phoebe']], ['Cage', ['Jhianna', 'Cay']], ['Receptionist', ['JD']], ['Head of FnB', ['Oliver']], ['Service (FnB)', ['Shout', 'Regene']]] },
    tipFix: { alias: {}, group: { Cashier: 'Cage', 'FnB Service': 'Service (FnB)+Head of FnB' } },
    tipSplit: [['Dealers', 55], ['MGM', 10], ['Consultant', 10], ['Floor', 7], ['Supervisor', 4], ['Cage', 4], ['Service', 6], ['Reception', 2], ['Employee incentive', 2]],
    tipPeople: { Dealers: ['Wilmer', 'Lhen', 'Mhaiy', 'Naj'], MGM: ['Owner'], Consultant: ['Geraldine'], Floor: ['Cey'], Supervisor: ['Phoebe'], Cage: ['Cay', 'Jhianna'], Service: ['Shout', 'Oliver', 'Regene'], Reception: ['JD'], 'Employee incentive': ['Incentive fund'] } });
  T.S.shifts[G] = { off: ['Oliver', 'Cay'] };
  const four = ['Wilmer', 'Naj', 'Lhen', 'Mhaiy'].map((n) => ({ n, a: '' })), got = {};
  for (const [p, v] of Object.entries(T.tipAllocRaw(four, [{ n: 'FnB Service', a: '1350' }], true, '4875'))) for (const [n, x] of T.tipTo(p, v, G)) got[n] = Math.round(((got[n] || 0) + x) * 100) / 100;
  assert.deepEqual(got, { Wilmer: 670.31, Naj: 670.31, Lhen: 670.31, Mhaiy: 670.31, Owner: 487.5, Geraldine: 487.5, Cey: 341.25, Phoebe: 195, Jhianna: 97.5, JD: 97.5, Shout: 547.5, Regene: 547.5, Oliver: 450, 'Incentive fund': 292.51 });
  assert.equal(Math.round(Object.values(got).reduce((a, b) => a + b, 0) * 100) / 100, 6225, 'TIP BOX + FnB, every chip');
  // Amounts left in the dealer lines are ignored once the box is used.
  assert.equal(T.tipAllocRaw([{ n: 'Wilmer', a: '999' }], [], true, '1000').Wilmer, 550);
  console.log('PASS cage tips tournament day: one TIP BOX, 55% shared equally by the dealers on duty, day off → Incentive fund');
}

// 26 Dec 2026: the close was saved twice, its tips count once; on-call TEY's 3,225 counts on 27 Dec, with the 1,773 already paid.
{
  const { TIP_ONCALL, tipDupFix } = new Function('FUND', [take('const TIP_DUP='), take('const TIP_ONCALL='), take('const TIP_SHEET='), take('function tipSheetFix('), take('function tipDupFix(')].join('\n') + '\nreturn {TIP_ONCALL,tipDupFix};')(F);
  const pouch = [{ a: 'chip', m: 'chips', v: 12250 }, { a: 'day', m: 'cash', v: -12250 }, { a: 'cf', m: 'cash', v: 12250 }];
  const one = { id: 'a', type: 'tips_out', date: '2026-12-26', amount: 12250, createdAt: '2026-12-27T05:17:01Z', legs: [...pouch, { a: 'tipsheld', p: 'Lhen', v: 12250 }] };
  const two = { ...one, id: 'b', createdAt: '2026-12-27T05:17:20Z' }, other = { ...one, id: 'c', date: '2026-12-25' };
  const pay = { id: 'p', type: 'op_out', date: '2026-12-27', amount: 2662, summary: 'Cash out · Other · On-Call salary-769 allowance-120 tip-1773', legs: [{ a: 'cf', m: 'cash', v: -2662 }] };
  const held = (l) => Math.round(l.flatMap((e) => e.legs).filter((g) => g.a === 'tipsheld').reduce((x, g) => x + g.v, 0) * 100) / 100;
  const got = tipDupFix([two, other, one, pay]);
  assert.equal(got[1], other); assert.equal(got[2], one); assert.deepEqual(got[0].legs, pouch);
  assert.equal(held([got[0], got[2]]), 12250); assert.equal(held([got[3]]), 1452); assert.deepEqual(got[3].legs[0], pay.legs[0]);
  assert.deepEqual(tipDupFix([one, other]), [one, other], 'saved once: nothing changes');
  assert.equal(tipDupFix([one, { ...two, voided: true }])[1].legs.length, 4, 'a voided duplicate is left alone');
  T.S.shifts['2026-12-27'] = { off: ['Naj', 'Cay'], absent: ['Lhen', 'Mhaiy', 'Shout'] };
  const by = {}; for (const [p, v] of TIP_ONCALL.legs.filter(([, v]) => v > 0)) for (const [n, x] of T.tipTo(p, v, '2026-12-27')) by[n] = (by[n] || 0) + x;
  assert.deepEqual(by, { 'TEY (On-Call)': 1773, Owner: 322.5, Geraldine: 322.5, Cey: 225.75, Phoebe: 129, Jhianna: 64.5, Oliver: 64.5, Regene: 64.5, JD: 64.5, 'Incentive fund': 194.25 });
  assert.equal(Object.values(by).reduce((a, b) => a + b, 0), 3225);
  // 24 / 25 Dec as on the staff sheet: who shares the TIP BOX, FnB rounding, Cage 125 shared, names in capitals.
  const day = (date, amount, legs, sh) => { T.S.shifts[date] = sh; const [x] = tipDupFix([{ type: 'tips_out', date, amount, legs: Object.entries(legs).map(([p, v]) => ({ a: 'tipsheld', p, v })) .concat(date === '2026-12-25' ? [{ a: 'tipsheld', p: 'Cay', v: 125 }] : [{ a: 'tipsheld', p: 'Cay', v: 25 }, { a: 'tipsheld', p: 'Jhianna', v: 25 }]) }]);
    const w = {}; for (const g of x.legs) for (const [n, v] of T.tipTo(g.p, g.v, date)) w[n] = Math.round(((w[n] || 0) + v) * 100) / 100; w.sum = Math.round(x.legs.reduce((a, g) => a + g.v, 0) * 100) / 100; return w; };
  const sh = (pc, x) => Object.fromEntries([['Owner', 10], ['Geraldine', 10], ['Cey', 7], ['Phoebe', 4], ['Cay', 2], ['Jhianna', 2], ['Shout', 2], ['Oliver', 2], ['Regene', 2], ['JD', 2]].map(([n, p]) => [n + ' · share', pc * p]).concat(Object.entries(x)));
  const a24 = day('2026-12-24', 1549, sh(11.75, { Lhen: 323.12, Mhaiy: 323.12, [F]: 23.51, Shout: 108, Oliver: 108, Regene: 108 }), { off: ['Cey', 'Jhianna', 'JD', 'Shout'], acting: { Wilmer: 'Floor Manager' } });
  assert.deepEqual([a24.Naj, a24.Mhaiy, a24.Lhen, a24.Wilmer, a24.sum], [215.41, 215.41, 215.41, 82.25, 1550]);
  const a25 = day('2026-12-25', 6373, sh(57.5, { Wilmer: 632.5, Mhaiy: 632.5, Naj: 632.5, OLIVER: 632.5, JHIANNA: 632.5, [F]: 115, Shout: 166, Oliver: 166, Regene: 166 }), { off: ['Lhen', 'Cey', 'Shout'], acting: { Wilmer: 'Floor Manager' } });
  assert.deepEqual([a25.Naj, a25.Mhaiy, a25.Lhen, a25.Wilmer, a25.Phoebe, a25.Jhianna, a25.Cay, a25.OLIVER, a25.sum], [790.62, 790.62, undefined, 402.5, 230, 968.12 - 0, 177.5, undefined, 6375]);
  console.log('PASS cage tips 26 Dec counted once; 27 Dec on-call TEY 3,225 with the 1,773 already paid');
}

// Two presses on the close button save it once.
{
  let saves = 0, release; const wait = new Promise((r) => { release = r; });
  const f = new Function('bizDay', 'flash', 'postCloseSave', [take('let closeBusy='), take('async function postClose(')].join('\n') + '\nreturn postClose;')(() => '2026-12-28', () => {}, async () => { await wait; saves++; return true; });
  const first = f(); await assert.rejects(f(), /still being saved/); release(); await first; await f();
  assert.equal(saves, 1); console.log('PASS cage close: a second press never saves the close twice');
}

// JOY's account is book-only: chips from it or back into it move no cash; other accounts keep the envelope moves.
{
  const f = new Function([take('const ownerAcct='), take('const noCashLegs=')].join('\n') + '\nreturn noCashLegs;')();
  const L = [{ a: 'chip', m: 'chips', v: -5000 }, { a: 'dep', p: 'x', v: -5000 }, { a: 'pd', m: 'cash', v: -5000 }, { a: 'day', m: 'cash', v: 5000 }];
  assert.deepEqual(f({ id: 'joy' }, L), L.slice(0, 2)); assert.deepEqual(f({ id: 'x', owner: true }, L), L.slice(0, 2)); assert.equal(f({ id: 'hee' }, L), L);
  console.log("PASS cage JOY's account: no cash moves");
}
