import assert from 'node:assert/strict';
import { shiftInfo, newPlan, checkDay, autoFill, personTotals, hoursOf, availability, DEFAULT_TEMPLATES as T, mondayOf, suggestTables, dayHours, workMap } from './core.js';

assert.equal(hoursOf('18:00', '02:00'), 8); assert.equal(hoursOf('13:00', '21:00'), 8); assert.equal(hoursOf('10:00', '10:00'), 24);
assert.equal(mondayOf('2026-12-06'), '2026-11-30'); assert.equal(mondayOf('2026-12-07'), '2026-12-07');

// Dealers = tables + 1; busy adds a table; tournament has two shifts.
let i = shiftInfo({ tpl: 'NIGHT' }, T, null, 'regular');
assert.deepEqual([i.tables, i.need.dealer, i.need.floor, i.hours], [2, 3, 1, 8]);
assert.equal(shiftInfo({ tpl: 'NIGHT' }, T, null, 'busy').need.dealer, 4);
assert.equal(shiftInfo({ tpl: 'NIGHT', tables: 1 }, T, null, 'regular').need.dealer, 2);
assert.equal(shiftInfo({ tpl: 'NIGHT', tables: 0 }, T, null, 'regular').need.dealer, 0);
assert.equal(shiftInfo({ tpl: 'NIGHT', need: { dealer: 5 } }, T, null, 'regular').need.dealer, 5, 'override');
assert.equal(newPlan('regular', T).shifts.length, 2); assert.equal(newPlan('tournament', T).shifts.length, 3);
assert.deepEqual(newPlan('tournament', [...T].reverse()).shifts.map((x) => x.tpl), ['TDAY', 'NIGHT', 'CLOSE'], 'time order');
const cl = shiftInfo({ tpl: 'CLOSE' }, T, null, 'regular'); assert.deepEqual([cl.need.cage, cl.need.dealer, cl.need.floor, cl.hours], [1, 0, 0, 2]); assert.equal(newPlan('closed', T).shifts.length, 0);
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
  const errs = checkDay(d, filled[d], ctx).filter((x) => x.level === 'error' && !/short/.test(x.text));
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

console.log('PASS staffing core: needs, plans, checks, availability, auto-fill (leave, usual off, overlap, spread, streak), suggested tables');
