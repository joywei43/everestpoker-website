// Excel template and upload: new shift codes, old codes kept for past days, write → read → parse round trip.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { staffOn, SHIFT_CODES, SHIFT_CODES_FROM, CODE_RENAMES, renameCodes, codeChanges, keepTimes, codesFor, parseSheet, scheduleTemplate, setPersonShift, personCode, shiftInfo } from './core.js';
import { writeXlsx, readXlsx, isDateFormat, serialToDay } from './xlsx.js';

// Switching from the old codes: A and E change times (N stays 20:00–04:00); B, DS, M, AF are kept for old days only.
const old = ['A 13:00 21:00', 'AF 18:00 02:00 floor', 'B 15:00 23:00', 'E 17:00 01:00', 'DS 18:00 02:00', 'M 19:00 03:00', 'N 20:00 04:00'].map((x) => { const [id, start, end, role] = x.split(' '); return { id, name: id, start, end, open: true, ...(role ? { role } : {}), _v: 3 }; });
const ch = codeChanges(old);
assert.deepEqual(ch.set.map((c) => c.id), SHIFT_CODES.map((c) => c.id), 'every new code is set (A/E/N change name and times)');
assert.deepEqual(ch.retire.map((t) => t.id), ['AF', 'B', 'DS', 'M']);
assert.deepEqual([...ch.timeChanged.keys()], ['A', 'E'], 'N keeps 20:00–04:00');
assert.deepEqual(codeChanges([...SHIFT_CODES, ...ch.retire.map((t) => ({ ...t, retired: true }))]).set.length, 0, 'nothing left after the switch');
// A day saved before the switch keeps 17:00–01:00 for E.
const p = { type: 'regular', shifts: [{ tpl: 'E', assign: { floor: ['Cey'] } }, { tpl: 'DS', assign: { dealer: ['Naj'] } }] };
const kept = keepTimes(p, ch.timeChanged);
assert.deepEqual(kept.shifts.map((s) => [s.tpl, s.start, s.end]), [['E', '17:00', '01:00'], ['DS', undefined, undefined]]);
assert.equal(keepTimes(kept, ch.timeChanged), null, 'already kept');
const after = [...SHIFT_CODES, ...ch.retire.map((t) => ({ ...t, retired: true }))];
assert.equal(shiftInfo(kept.shifts[0], after).start, '17:00', 'old day still 17:00'); assert.equal(shiftInfo({ tpl: 'E' }, after).start, '18:30', 'new day 18:30');

// Second switch (17 Dec): DA–DE renamed by start hour. They are retired, and saved days move to the new names.
const live = [...SHIFT_CODES.filter((c) => c.team === 'ops'), ...Object.entries({ DA: '13:00', DB: '15:00', DC: '17:00', DD: '19:00', DE: '21:00' }).map(([id, st]) => ({ id, name: id, start: st, end: '', open: true, team: 'dealer', role: 'dealer', _v: 1 }))];
const ch2 = codeChanges(live);
assert.deepEqual(ch2.set.map((c) => c.id), ['FO', 'FE', 'FN', 'D14', 'D15', 'D17', 'D18', 'D19', 'D20', 'D21']); assert.deepEqual(ch2.retire.map((t) => t.id), ['DA', 'DB', 'DC', 'DD', 'DE']);
const dayOld = { type: 'regular', shifts: [{ tpl: 'DD', assign: { dealer: ['Mhaiy'] } }, { tpl: 'D19', assign: { dealer: ['Naj'] } }, { tpl: 'E', assign: { floor: ['Cey'] } }] };
assert.deepEqual(renameCodes(dayOld).shifts, [{ tpl: 'D19', assign: { dealer: ['Mhaiy', 'Naj'] } }, { tpl: 'FE', assign: { floor: ['Cey'] } }]);
// Floor on an Operation code moves to the Floor code; the rest of that shift stays (Wilmer acting Floor on O, Cay cage on O).
assert.deepEqual(renameCodes({ type: 'regular', shifts: [{ tpl: 'O', assign: { cage: ['Cay'], floor: ['Wilmer'] } }, { tpl: 'D19', assign: { dealer: ['Naj'] } }] }).shifts, [{ tpl: 'FO', assign: { floor: ['Wilmer'] } }, { tpl: 'O', assign: { cage: ['Cay'] } }, { tpl: 'D19', assign: { dealer: ['Naj'] } }]);
// FO / FE / FN always work as Floor, and only people who can do Floor see them.
assert.deepEqual(setPersonShift({ type: 'regular', shifts: [] }, { name: 'Wilmer', roles: ['dealer', 'floor'] }, 'FE', SHIFT_CODES).shifts[0].assign, { floor: ['Wilmer'] });
assert.equal(codesFor({ roles: ['cage'] }, SHIFT_CODES).map((t) => t.id).join(' '), 'O A E N');
assert.ok(['FO', 'FE', 'FN'].every((c) => codesFor({ roles: ['dealer', 'floor'] }, SHIFT_CODES).some((t) => t.id === c)));
assert.equal(renameCodes({ type: 'regular', shifts: [{ tpl: 'E', assign: { cage: ['Cay'] } }] }), null);
// An upload typed with the old names reads as the new ones.
assert.deepEqual(parseSheet([['Name', '12/20', '12/21'], ['Naj', 'DD', 'DE']], [{ name: 'Naj', roles: ['dealer'] }], [...after, ...ch2.retire.map((t) => ({ ...t, retired: true }))], 2026).entries.map((e) => e.code), ['D19', 'D21']);

// Third switch (1 Jan 2027, tournaments at 14:00): O / FO start 13:30, D13 → D14. December days keep 12:30 and D13.
const dec = [...SHIFT_CODES.filter((c) => c.id !== 'D14').map((c) => ({ ...c, ...(['O', 'FO'].includes(c.id) ? { start: '12:30', end: '20:30' } : {}), _v: 1 })), { id: 'D13', name: 'Dealer 13:00', start: '13:00', end: '21:00', open: true, team: 'dealer', role: 'dealer', _v: 1 }];
const ch3 = codeChanges(dec); assert.deepEqual(ch3.set.map((c) => c.id), ['O', 'FO', 'D14']); assert.deepEqual(ch3.retire.map((t) => t.id), ['D13']); assert.equal(SHIFT_CODES_FROM, '2027-01-01');
const live3 = [...SHIFT_CODES, { ...dec.at(-1), retired: true }], tday = { type: 'tournament', shifts: [{ tpl: 'FO', assign: { floor: ['Cey'] } }, { tpl: 'O', assign: { cage: ['Cay'] } }, { tpl: 'D13', assign: { dealer: ['Naj'] } }] };
assert.deepEqual(keepTimes(tday, ch3.timeChanged).shifts.map((x) => { const i = shiftInfo(x, live3); return `${x.tpl} ${i.start}-${i.end}`; }), ['FO 12:30-20:30', 'O 12:30-20:30', 'D13 13:00-21:00']);
assert.deepEqual(renameCodes(tday).shifts.map((x) => { const i = shiftInfo(x, live3); return `${x.tpl} ${i.start}-${i.end}`; }), ['FO 13:30-21:30', 'O 13:30-21:30', 'D14 14:00-22:00']);
assert.equal(parseSheet([['Name', '2027-01-08', '2027-01-09'], ['Naj', 'D13', 'D14']], [{ name: 'Naj', roles: ['dealer'] }], live3, 2027).entries.map((e) => e.code).join(), 'D14,D14');

// Planner list: ops codes for the operation team, dealer codes for dealers, both for a floor who can deal; no retired codes.
const ids = (p) => codesFor(p, after).map((t) => t.id).join(' ');
assert.equal(ids({ roles: ['cage'] }), 'O A E N'); assert.equal(ids({ roles: ['dealer'] }), 'D14 D15 D17 D18 D19 D20 D21'); assert.equal(ids({ roles: ['floor', 'dealer'] }), 'O A E N FO FE FN D14 D15 D17 D18 D19 D20 D21');
// Dealer codes work as Dealer whatever the main job; ops codes as the main job.
let plan = setPersonShift({ type: 'regular', shifts: [] }, { name: 'Wilmer', roles: ['floor', 'dealer'] }, 'D19', after);
plan = setPersonShift(plan, { name: 'Cey', roles: ['floor', 'dealer'] }, 'E', after);
assert.deepEqual(plan.shifts.map((s) => [s.tpl, Object.keys(s.assign)[0]]), [['D19', 'dealer'], ['E', 'floor']]);
// Wilmer (main job dealer, can do Floor) on an Operation code = acting Floor for those hours; a dealer with no other job stays dealer.
assert.deepEqual(setPersonShift({ type: 'regular', shifts: [] }, { name: 'Wilmer', roles: ['dealer', 'floor'] }, 'E', after).shifts[0].assign, { floor: ['Wilmer'] });
assert.deepEqual(setPersonShift({ type: 'regular', shifts: [] }, { name: 'Wilmer', roles: ['dealer', 'floor'] }, 'D19', after).shifts[0].assign, { dealer: ['Wilmer'] });
assert.deepEqual(setPersonShift({ type: 'regular', shifts: [] }, { name: 'Naj', roles: ['dealer'] }, 'O', after).shifts[0].assign, { dealer: ['Naj'] });

// Year: 1/5 typed in December is next January.
assert.equal(parseSheet([['Name', '12/30', '1/5'], ['Cey', 'E', 'O']], [{ name: 'Cey', roles: ['floor'] }], after, 2026, '2026-12-20').days.join(), '2026-12-30,2027-01-05');
// Old codes are read but reported; rows with no codes are not people (section titles, on-call).
const ps = parseSheet([['Name', '12/16', '12/17'], ['Cey', 'DS', 'E'], ['On-call', '', ''], ['Dealers', '', '']], [{ name: 'Cey', roles: ['floor'] }], after, 2026);
assert.deepEqual(ps.oldCodes, ['DS']); assert.deepEqual(ps.unknownRows, []);

// Template → .xlsx → read back → parse: same people, days and codes.
const people = [{ name: 'Cey', roles: ['floor', 'dealer'] }, { name: 'Naj', roles: ['dealer'] }, { name: 'Jhiana', roles: ['cage'] }, { name: 'Gone', roles: ['cage'], status: 'inactive' }];
const days = ['2026-12-30', '2026-12-31', '2027-01-01'];
const plans = { '2026-12-30': setPersonShift(setPersonShift({ type: 'regular', shifts: [] }, people[0], 'O', after), people[1], 'D21', after) };
const sheets = scheduleTemplate({ days, people, plans, templates: after, settings: null });
assert.deepEqual(sheets[0].rows.slice(3, 6).map((r) => r[1].v), ['Cey', 'Jhiana', 'Naj'], 'operation team first, dealers last, inactive left out');
const bytes = writeXlsx(sheets);
const rows = await readXlsx(bytes);
assert.equal(rows[2][2], '2026-12-30', 'dates come back as days'); assert.equal(rows[3][2], 'O');
const back = parseSheet(rows, people, after, 2026);
assert.deepEqual(back.days, days);
assert.deepEqual(back.entries.filter((e) => e.code).map((e) => `${e.person.name} ${e.day} ${e.code}`), ['Cey 2026-12-30 O', 'Naj 2026-12-30 D21']);
assert.deepEqual([back.unknownRows, back.unknownCodes, back.oldCodes], [[], [], []]);
// Filled in "by Geraldine" and read again.
sheets[0].rows[4][3] = { v: 'A', s: 3 }; sheets[0].rows[5][4] = { v: 'D17', s: 3 };
const again = parseSheet(await readXlsx(writeXlsx(sheets)), people, after, 2026);
assert.ok(again.entries.some((e) => e.person.name === 'Jhiana' && e.day === '2026-12-31' && e.code === 'A'));
assert.ok(again.entries.some((e) => e.person.name === 'Naj' && e.day === '2027-01-01' && e.code === 'D17'));

// Last day: Ysay (left 15 Dec) is on the list for the week of 14 Dec, gone from 21 Dec; the template leaves him out then.
const ysay = { name: 'Ysay', roles: ['dealer'], lastDay: '2026-12-15' };
assert.ok(staffOn(ysay, '2026-12-14') && staffOn(ysay, '2026-12-15') && !staffOn(ysay, '2026-12-16'));
assert.equal(scheduleTemplate({ days: ['2026-12-21', '2026-12-22'], people: [...people, ysay], plans: {}, templates: after, settings: null })[0].rows.slice(3).some((r) => r && r[1] && r[1].v === 'Ysay'), false);
assert.equal(scheduleTemplate({ days: ['2026-12-14', '2026-12-15'], people: [...people, ysay], plans: {}, templates: after, settings: null })[0].rows.slice(3).some((r) => r && r[1] && r[1].v === 'Ysay'), true);

// Formats and serials as Excel writes them.
assert.ok(isDateFormat(14) && isDateFormat(164, 'm/d') && isDateFormat(165, 'ddd m/d') && !isDateFormat(0) && !isDateFormat(164, '0.00') && !isDateFormat(165, 'h:mm'));
assert.equal(serialToDay(46372), '2026-12-16'); assert.equal(serialToDay(44927, true), '2027-01-02');

// A workbook saved by a spreadsheet program (shared strings, deflate, real dates), if one is given.
if (process.argv[2]) {
  const r = await readXlsx(readFileSync(process.argv[2]));
  const x = parseSheet(r, [{ name: 'Cey', roles: ['floor'] }, { name: 'Naj', roles: ['dealer'] }], after, 2026);
  assert.deepEqual(x.days, ['2026-12-16', '2026-12-17']);
  assert.deepEqual(x.entries.map((e) => `${e.person.name} ${e.day} ${e.code}`), ['Cey 2026-12-16 E', 'Cey 2026-12-17 ', 'Naj 2026-12-16 D19', 'Naj 2026-12-17 D21']);
}
console.log('PASS staffing xlsx: new codes, old codes kept for past days, planner lists, template round trip');
