import assert from 'node:assert/strict';
import { extraRuns, extraHours, lateOf, overtimeOf, overtimeMissing, workedHours, actualOf, usage, runsToMinutes, coverage, hourGaps, setPersonShift, personCode, timeline, parseSheet, shiftInfo, newPlan, checkDay, autoFill, personTotals, hoursOf, availability, DEFAULT_TEMPLATES as T, mondayOf, suggestTables, dayHours, workMap } from './core.js';

assert.equal(hoursOf('18:00', '02:00'), 8); assert.equal(hoursOf('13:00', '21:00'), 8); assert.equal(hoursOf('10:00', '10:00'), 24);
assert.equal(mondayOf('2026-12-06'), '2026-11-30'); assert.equal(mondayOf('2026-12-07'), '2026-12-07');

// Dealers = tables + 1; busy adds a table; tournament has two shifts.
let i = shiftInfo({ tpl: 'NIGHT' }, T, null, 'regular');
assert.deepEqual([i.tables, i.need.dealer, i.need.floor, i.hours], [2, 3, 1, 8]);
assert.equal(shiftInfo({ tpl: 'NIGHT' }, T, null, 'busy').need.dealer, 4);
assert.equal(shiftInfo({ tpl: 'NIGHT', tables: 1 }, T, null, 'regular').need.dealer, 2);
assert.equal(shiftInfo({ tpl: 'NIGHT', tables: 0 }, T, null, 'regular').need.dealer, 0);
assert.equal(shiftInfo({ tpl: 'NIGHT', need: { dealer: 5 } }, T, null, 'regular').need.dealer, 5, 'override');
assert.equal(newPlan('regular', T).shifts.length, 1); assert.equal(newPlan('tournament', T).shifts.length, 2);
assert.deepEqual(newPlan('tournament', [...T].reverse()).shifts.map((x) => x.tpl), ['TDAY', 'NIGHT'], 'time order'); assert.equal(newPlan('closed', T).shifts.length, 0);
const night = shiftInfo({ tpl: 'NIGHT' }, T, null, 'regular'), day = shiftInfo({ tpl: 'TDAY' }, T, null, 'tournament');
assert.ok(day.from < night.from && night.from < day.to, 'overlap 18–21'); assert.equal(night.to, 16 * 60, '02:00 = 16h after 10:00');

const people = [
  { name: 'Cey', roles: ['floor', 'reception'] }, { name: 'Phoebe', roles: ['floor', 'reception'] }, { name: 'Jhianna', roles: ['cage', 'reception', 'floor'] },
  { name: 'Mary Anne', roles: ['cage'] }, { name: 'Shout', roles: ['service'] }, { name: 'Oliver', roles: ['service'] }, { name: 'Regene', roles: ['service'], fixedOff: [1] },
  { name: 'JD', roles: ['reception', 'floor'] },
  ...['Wilmer', 'Lhen', 'Mhaiy', 'Ysay', 'Naj'].map((n) => ({ name: n, roles: ['dealer'] })), { name: 'Old', roles: ['dealer'], status: 'inactive' },
];
const leaves = [{ name: 'Ysay', from: '2026-12-08', to: '2026-12-09', status: 'approved' }, { name: 'Naj', from: '2026-12-08', to: '2026-12-08', status: 'pending' }];
const ctx = { templates: T, settings: { maxDaysInRow: 6 }, people, leaves };

assert.equal(availability(people.find((p) => p.name === 'Ysay'), '2026-12-08', leaves).block, 'On leave');
assert.ok(availability(people.find((p) => p.name === 'Naj'), '2026-12-08', leaves).warn);
assert.ok(availability(people.find((p) => p.name === 'Regene'), '2026-12-07', leaves).warn, 'Monday usual off');
assert.equal(availability(people.find((p) => p.name === 'Old'), '2026-12-07', []).block, 'Inactive');

// checkDay
let plan = { type: 'regular', shifts: [{ tpl: 'NIGHT', assign: { floor: ['Cey'], dealer: ['Ysay', 'Wilmer'], service: ['Shout', 'Shout'], cage: ['Shout'] } }] };
let iss = checkDay('2026-12-08', plan, ctx).map((x) => x.text).join(' | ');
assert.match(iss, /Dealer short 1/); assert.match(iss, /Receptionist short 1/); assert.match(iss, /Ysay: On leave/);
assert.match(iss, /Shout is not marked as Cage/); assert.match(iss, /Shout is in Night twice/); assert.match(iss, /Service \(FnB\) over by 1/);

// Tournament day: the night floor person cannot also be the day floor person (shifts overlap).
plan = { type: 'tournament', shifts: [{ tpl: 'TDAY', assign: { floor: ['Cey'] } }, { tpl: 'NIGHT', assign: { floor: ['Cey'] } }] };
assert.match(checkDay('2026-12-08', plan, ctx).map((x) => x.text).join('|'), /two shifts that overlap/);
assert.equal(dayHours(workMap(plan, T, null).get('cey')), 13, '13:00–02:00 counted once');

// autoFill a week: full coverage where possible, nobody on leave, no double booking, work spread out.
const days = ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13'];
const plans = Object.fromEntries(days.map((d) => [d, newPlan(['2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11'].includes(d) ? 'tournament' : 'regular', T)]));
plans['2026-12-13'] = newPlan('closed', T);
plans['2026-12-07'].shifts[0].assign.floor = ['Phoebe']; // kept
const { plans: filled, unfilled } = autoFill(days, plans, ctx);
assert.deepEqual(filled['2026-12-07'].shifts[0].assign.floor, ['Phoebe']);
for (const d of days) {
  const errs = checkDay(d, filled[d], ctx).filter((x) => x.level === 'error' && !/short/.test(x.text) && !x.hour);
  assert.deepEqual(errs, [], d + ' no hard errors');
  for (const [, slots] of workMap(filled[d], T, null)) assert.ok(!slots.some((a, k) => slots.some((b, j) => j !== k && a.from < b.to && b.from < a.to)), 'no overlaps');
}
assert.ok(!JSON.stringify(filled['2026-12-08']).includes('Ysay'), 'Ysay on leave'); assert.ok(!JSON.stringify(filled['2026-12-08']).includes('"Naj"'), 'pending leave avoided');
assert.ok(!JSON.stringify(filled['2026-12-07']).includes('Regene'), 'usual day off avoided');
// Tournament days need 6 dealers (two shifts × 3) but only 5 dealers exist (and Ysay is on leave) → reported unfilled.
assert.ok(unfilled.some((u) => u.day === '2026-12-08' && /Dealer/.test(u.text)));
const tot = personTotals(days, filled, ctx);
const dealerDays = tot.filter((p) => ['Wilmer', 'Lhen', 'Mhaiy'].includes(p.name)).map((p) => p.days);
assert.ok(Math.max(...dealerDays) - Math.min(...dealerDays) <= 1, 'dealers spread evenly');

// Streak limit: someone who worked 6 days before is not auto-filled on day 7.
const before = Object.fromEntries(['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06'].map((d) => [d, { type: 'regular', shifts: [{ tpl: 'NIGHT', assign: { cage: ['Mary Anne'] } }] }]));
const one = autoFill(['2026-12-07'], { '2026-12-07': newPlan('regular', T) }, ctx, before).plans['2026-12-07'];
assert.deepEqual(one.shifts[0].assign.cage, ['Jhianna'], 'Mary Anne rests after 6 days');
assert.ok(personTotals(['2026-12-07'], { '2026-12-07': { type: 'regular', shifts: [{ tpl: 'NIGHT', assign: { cage: ['Mary Anne'] } }] } }, ctx, before).find((p) => p.name === 'Mary Anne').warn[0].includes('7 days in a row'));

// Suggested tables from history: busiest hour inside the shift (index 0 = 10:00).
const row = Array(24).fill(0); row[9] = 1.2; row[11] = 2.6; row[20] = 4;
assert.equal(suggestTables(row, 10, night), 3);


// Shift codes (time slots, no fixed headcount) and hour-by-hour coverage.
const codes = [{ id: 'E', start: '18:00', end: '02:00', open: true }, { id: 'DS', start: '14:00', end: '22:00', open: true }, { id: 'N', start: '20:00', end: '04:00', open: true }];
const cctx = { templates: codes, settings: null, people, leaves: [] };
const P = (n) => people.find((p) => p.name === n);
let cp = { type: 'regular', shifts: [] };
assert.equal(newPlan('regular', codes).shifts.length, 0, 'codes are never added on their own');
for (const [n, c] of [['Wilmer', 'E'], ['Lhen', 'N'], ['Cey', 'DS'], ['Shout', 'E'], ['Jhianna', 'E'], ['JD', 'E']]) cp = setPersonShift(cp, P(n), c, codes);
assert.equal(personCode(cp, 'Lhen'), 'N'); assert.equal(personCode(cp, 'Naj'), '');
cp = setPersonShift(cp, P('Lhen'), 'E', codes); assert.equal(personCode(cp, 'Lhen'), 'E'); assert.ok(!cp.shifts.some((x) => x.tpl === 'N'), 'empty code removed');
cp = setPersonShift(cp, P('Lhen'), 'N', codes);
const cov = coverage(cp, cctx);
assert.deepEqual(cov.dealer[8], ['Wilmer'], '18:00 Wilmer'); assert.equal(cov.dealer[15].length, 2, '01:00 both'); assert.deepEqual(cov.dealer[17], ['Lhen'], '03:00 Lhen');
const gaps = hourGaps(cp, cctx).map((g) => g.role + ' ' + g.label);
assert.ok(gaps.includes('floor 22:00–04:00'), gaps.join()); assert.ok(gaps.includes('cage 02:00–04:00')); assert.ok(gaps.includes('service 02:00–04:00'));
assert.ok(!gaps.some((g) => g.startsWith('floor 14')), 'no dealers 14–18: not checked');
assert.ok(checkDay('2026-12-07', cp, cctx).some((x) => x.hour && /No Floor 22:00–04:00/.test(x.text)));
assert.ok(!checkDay('2026-12-07', cp, cctx).some((x) => /short|over/.test(x.text)), 'codes have no headcount');
assert.equal(timeline(cp, cctx)[0].role, 'floor');
// Paste from the schedule sheet.
const ps = [{ ...P('Jhianna'), aliases: ['Jhiana'] }, P('Cey'), P('Naj')];
const sh = parseSheet([['', '', 'Tue', 'Wed'], ['DEPT.', 'Name', '12/1', '12/2'], ['Floor Manager', 'Cey', 'DS', 'E'], ['Cage', 'Jhiana', 'N', 'OFF'], ['Dealer', 'Naj', 'n', 'XX'], ['MGR', 'Geraldine', 'E', '-'], ['DAILY HEAD COUNT', '', '10', '8']], ps, codes, 2026);
assert.deepEqual(sh.days, ['2026-12-01', '2026-12-02']);
assert.deepEqual(sh.entries.map((e) => `${e.person.name} ${e.day} ${e.code}`), ['Cey 2026-12-01 DS', 'Cey 2026-12-02 E', 'Jhianna 2026-12-01 N', 'Jhianna 2026-12-02 ', 'Naj 2026-12-01 N', 'Naj 2026-12-02 ']);
assert.deepEqual(sh.unknownNames, ['Geraldine']); assert.deepEqual(sh.unknownCodes, ['XX']);

// Staff time vs tables: one table 20:00–02:00 (600–960), a second 22:00–00:00 (720–840).
const ucodes = [{ id: 'E', start: '17:00', end: '01:00', open: true }, { id: 'N', start: '20:00', end: '04:00', open: true }, { id: 'DS', start: '18:00', end: '02:00', open: true }];
let up = { type: 'regular', shifts: [] };
for (const [n, c] of [['Wilmer', 'E'], ['Lhen', 'E'], ['Mhaiy', 'DS'], ['Naj', 'N'], ['Shout', 'N']]) up = setPersonShift(up, P(n), c, ucodes);
const uctx = { templates: ucodes, settings: null, people, leaves: [] };
const u = usage(up, uctx, [{ table: 'T1', from: 600, to: 960 }, { table: 'T2', from: 720, to: 840 }]);
assert.equal(u.tableMin, 360 + 120);
const idleOf = (n) => u.person.find((x) => x.name === n).idleMin;
assert.equal(idleOf('Wilmer'), 180, 'E 17:00 on, no set-up time before the 20:00 opening → 3 h idle');
assert.equal(idleOf('Naj'), 90, 'N ends 04:00, close-down ends 02:30 → 1.5 h idle');
assert.equal(idleOf('Mhaiy'), 120, '18:00–20:00 idle; 01:00–02:00 table still open');
assert.equal(idleOf('Shout'), 90, 'service counts too');
// Dealers: 19:30–21:30 one table needed (2 dealers) but 4 on (Wilmer, Lhen, Mhaiy, Naj from 20:00) → extras.
assert.equal(u.extraDealer[600 - 30], 0, '19:30: no table yet, nothing needed (idle, not extra)'); assert.equal(u.extraDealer[610], 2, '20:10: 4 dealers, 1 table → 2 extra');
assert.equal(u.extraDealer[750], 1, '22:30: 2 tables need 3, 4 on → 1 extra'); assert.equal(u.extraDealer[900], 0, '01:00: T1 only, Mhaiy + Naj = 2 needed'); 
assert.equal(usage(up, uctx, [{ table: 'T1', from: 600, to: 960 }], ['Naj']).person.some((x) => x.name === 'Naj'), false, 'absent left out');
assert.deepEqual(runsToMinutes([{ table_name: 'T1', opened_at: 1000 + 600 * 60, closed_at: null }], 1000, 1000 + 700 * 60), [{ table: 'T1', from: 600, to: 700, live: true }]);

// Overtime: N ends 04:00 → left 05:30 = 90 min; E ends 01:00 → left 00:30 = 0; not planned → null.
assert.deepEqual(overtimeOf(up, uctx, 'Naj', '05:30'), { from: 1080, to: 1170, minutes: 90 });
assert.equal(overtimeOf(up, uctx, 'Wilmer', '00:30').minutes, 0);
assert.equal(overtimeOf(up, uctx, 'Cey', '03:00'), null);

// Late: E starts 17:00 → arrived 17:25 = 25 min; early arrival = 0.
assert.deepEqual(lateOf(up, uctx, 'Wilmer', '17:25'), { start: '17:00', minutes: 25 });
assert.equal(lateOf(up, uctx, 'Wilmer', '16:50').minutes, 0);

// Actual hours typed in Today. Naj N 20:00–04:00.
const code = personCode(up, 'Naj'), wk = (start, end, more = {}) => ({ ...uctx, marks: { Naj: { work: { [code]: { start, end } }, ...more } } });
const najBar = (c) => timeline(up, c).find((b) => b.name === 'Naj');
assert.deepEqual([najBar(wk('21:30', '03:00')).from, najBar(wk('21:30', '03:00')).to], [690, 1020]);
assert.equal(najBar(uctx).from, 600, 'no marks: the plan');
assert.equal(actualOf({ Naj: { work: { XX: { start: '21:00', end: '03:00' } } } }, 'Naj', code), null, 'hours of another code are not used');
assert.equal(usage(up, wk('20:00', '02:30'), [{ table: 'T1', from: 600, to: 960 }]).person.find((x) => x.name === 'Naj').idleMin, 0, 'left early: idle time gone');
assert.equal(overtimeOf(up, wk('21:00', '05:00'), 'Naj', '05:00').minutes, 0, 'moved shift, same length: no overtime');
assert.equal(overtimeMissing(up, wk('21:00', '05:00'), 'Naj'), 0);
assert.equal(overtimeMissing(up, wk('20:00', '05:30'), 'Naj'), 90, 'longer than planned, not recorded');
assert.equal(overtimeMissing(up, wk('20:00', '05:30', { ot: { until: '05:30' } }), 'Naj'), 0);
assert.equal(workedHours(up, wk('20:00', '05:30', { ot: { until: '05:30' } }), 'Naj'), 9.5, 'overtime not counted twice');
assert.equal(workedHours(up, wk('21:30', '03:00'), 'Naj'), 5.5); assert.equal(workedHours(up, uctx, 'Naj'), 8);
assert.equal(workedHours(up, wk('21:30', '03:00', { status: 'absent' }), 'Naj'), 0);
assert.equal(actualOf(wk('22:00', '10:00').marks, 'Naj', code).to, 1440, 'to the end of the business day');
assert.equal(lateOf(up, wk('21:00', '04:00'), 'Naj', '20:40').minutes, 40, 'late is measured against the plan');

// A weekday row that does not match the dates (file made with last year's dates) is reported.
const yr = (y) => parseSheet([['', 'fri', 'sat'], ['Name', `${y}-01-01`, `${y}-01-02`], ['Naj', '-', '-']], [{ name: 'Naj', roles: ['dealer'] }], [], 2026).weekdayOff;
assert.deepEqual(yr(2026), [{ day: '2026-01-01', text: 'fri' }, { day: '2026-01-02', text: 'sat' }]); assert.deepEqual(yr(2027), []);

// Tournament tables typed in: TT1 13:00–19:00, TT2 14:30–19:00 → counted like PPM tables.
const tp = { ...up, extraTables: [{ name: 'Tournament 1', start: '13:00', end: '19:00' }, { name: 'Tournament 2', start: '14:30', end: '19:00' }] };
assert.deepEqual(extraRuns(tp).map((r) => [r.from, r.to]), [[180, 540], [270, 540]]); assert.equal(extraHours(tp), 10.5);
assert.deepEqual(extraRuns({ extraTables: [{ start: '22:00', end: '02:00' }] }).map((r) => [r.from, r.to]), [[720, 960]], 'past midnight');

// A table split into two runs (closed and reopened) counts as one table.
const split = usage(up, uctx, [{ table: 'T1', from: 600, to: 700 }, { table: 'T1', from: 700, to: 960 }]);
assert.equal(split.need[700], 1); assert.equal(split.tableMin, 360);
// Paused and reopened: 30-minute close-down after the pause still counts, no set-up before the reopening.
const pause = usage(up, uctx, [{ table: 'T1', from: 600, to: 660 }, { table: 'T1', from: 720, to: 960 }]);
assert.deepEqual([pause.need[665], pause.need[689], pause.need[690], pause.need[719], pause.need[720], pause.need[989], pause.need[990]], [1, 1, 0, 0, 1, 1, 0]);

// A code that fixes the role: Wilmer (main job dealer) on AF works as Floor.
assert.deepEqual(setPersonShift({ type: 'regular', shifts: [] }, P('Wilmer'), 'AF', [{ id: 'AF', start: '13:00', end: '21:00', open: true, role: 'floor' }]).shifts[0].assign, { floor: ['Wilmer'] });

// Flexible people are not counted in staff usage.
assert.equal(usage(up, { ...uctx, people: people.map((p) => p.name === 'Shout' ? { ...p, flexible: true } : p) }, [{ table: 'T1', from: 600, to: 960 }]).person.some((x) => x.name === 'Shout'), false);

console.log('PASS staffing core: needs, plans, checks, availability, auto-fill (leave, usual off, overlap, spread, streak), suggested tables');
