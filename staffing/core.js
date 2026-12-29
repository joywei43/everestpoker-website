// Staffing rules shared by the page and its tests: what each shift needs, who can work it, coverage checks and auto-fill.
// A day plan: { type, shifts:[{ tpl, start?, end?, tables?, need?:{role:n}, assign:{role:[names]} }], note }

export const DAY_TYPES = [
  { id: 'regular', name: 'Regular' },
  { id: 'busy', name: 'Busy (foreign players / event)' },
  { id: 'tournament', name: 'Tournament' },
  { id: 'closed', name: 'Closed' },
];
export const DEFAULT_ROLES = [
  { id: 'floor', name: 'Floor' },
  { id: 'dealer', name: 'Dealer' },
  { id: 'service', name: 'Service (FnB)' },
  { id: 'reception', name: 'Admin / Receptionist' },
  { id: 'cage', name: 'Cage' },
];
// hourlyMin: while any dealer is on, at least this many of each role should be working (checked hour by hour).
export const DEFAULT_SETTINGS = { roles: DEFAULT_ROLES, dealerExtra: 1, maxDaysInRow: 6, maxWeekHours: 48, hourlyMin: { floor: 1, reception: 1, cage: 1, service: 1 } };
// Dealers: tables + 1 (2 dealers run 1 table, 3 dealers run 2 tables). Tournament days have a day shift and a night shift.
export const DEFAULT_TEMPLATES = [
  { id: 'NIGHT', name: 'Night', start: '18:00', end: '02:00', tablesBy: { regular: 2, busy: 3, tournament: 2 }, need: { floor: 1, service: 1, reception: 1, cage: 1 } },
  { id: 'TDAY', name: 'Tournament day', start: '13:00', end: '21:00', tablesBy: { tournament: 2 }, need: { floor: 1, service: 1, reception: 1, cage: 1 } },
];

// Everest's shift codes: each is a time slot; who works is set per person per day.
// Operation team (Floor, Cage, Admin / Reception, Service) work as their main job; dealer codes always work as Dealer.
// Changes on the day (acting Floor, swaps) are made in Today, not with extra codes.
export const SHIFT_CODES = [
  { id: 'O', name: 'Opening (tournament open)', start: '13:30', end: '21:30', open: true, team: 'ops' },
  { id: 'A', name: 'Afternoon', start: '15:00', end: '23:00', open: true, team: 'ops' },
  { id: 'E', name: 'Evening (cash open)', start: '18:30', end: '02:30', open: true, team: 'ops' },
  { id: 'N', name: 'Night', start: '20:00', end: '04:00', open: true, team: 'ops' },
  // Floor codes (17 Dec 2026): whoever is on FO / FE / FN is that day's Floor and takes the Floor tip share
  // (someone outside the Floor tip group, e.g. Wilmer when Cey is off, goes to the cage as acting Floor).
  { id: 'FO', name: 'Floor opening', start: '13:30', end: '21:30', open: true, team: 'floor', role: 'floor' },
  { id: 'FE', name: 'Floor evening', start: '18:30', end: '02:30', open: true, team: 'floor', role: 'floor' },
  { id: 'FN', name: 'Floor night', start: '20:00', end: '04:00', open: true, team: 'floor', role: 'floor' },
  // Dealer codes are named by their start hour (17 Dec 2026): D14 and D15 for tournaments, D17–D21 for the cash game.
  // From 1 Jan 2027 tournaments start at 14:00: D13 became D14, and the Opening codes O / FO start 13:30 (12:30 before).
  { id: 'D14', name: 'Dealer 14:00', start: '14:00', end: '22:00', open: true, team: 'dealer', role: 'dealer' },
  { id: 'D15', name: 'Dealer 15:00', start: '15:00', end: '23:00', open: true, team: 'dealer', role: 'dealer' },
  { id: 'D17', name: 'Dealer 17:00', start: '17:00', end: '01:00', open: true, team: 'dealer', role: 'dealer' },
  { id: 'D18', name: 'Dealer 18:00', start: '18:00', end: '02:00', open: true, team: 'dealer', role: 'dealer' },
  { id: 'D19', name: 'Dealer 19:00', start: '19:00', end: '03:00', open: true, team: 'dealer', role: 'dealer' },
  { id: 'D20', name: 'Dealer 20:00', start: '20:00', end: '04:00', open: true, team: 'dealer', role: 'dealer' },
  { id: 'D21', name: 'Dealer 21:00', start: '21:00', end: '05:00', open: true, team: 'dealer', role: 'dealer' },
];
// Codes replaced by another code (same hours, except D13 → D14, an hour later): days from SHIFT_CODES_FROM that use them are moved to the new code.
export const CODE_RENAMES = { DA: 'D14', D13: 'D14', DB: 'D15', DC: 'D17', DD: 'D19', DE: 'D21' };
export const SHIFT_CODES_FROM = '2027-01-01';
export const TEAMS = [{ id: 'floor', name: 'Floor' }, { id: 'ops', name: 'Operation team' }, { id: 'dealer', name: 'Dealers' }];
// From SHIFT_CODES_FROM, a Floor on an Operation code moves to the Floor code with the same hours.
export const FLOOR_CODES = { O: 'FO', E: 'FE', N: 'FN' };
// What switching to SHIFT_CODES changes: codes to add or change, and other shift codes to keep for old days only.
export function codeChanges(templates) {
  const have = new Map((templates || []).map((t) => [t.id, t])), same = (a, b) => ['name', 'start', 'end', 'team', 'role'].every((k) => (a[k] || '') === (b[k] || '')) && !!a.open === !!b.open && !a.retired;
  const set = SHIFT_CODES.filter((c) => !have.has(c.id) || !same(have.get(c.id), c)).map((c) => ({ ...c, old: have.get(c.id) || null }));
  const retire = (templates || []).filter((t) => t.open && !t.retired && !SHIFT_CODES.some((c) => c.id === t.id));
  // Codes whose times change: days already saved before SHIFT_CODES_FROM keep the old times written on the day.
  const timeChanged = new Map(set.filter((c) => c.old && (c.old.start !== c.start || c.old.end !== c.end)).map((c) => [c.id, { start: c.old.start, end: c.old.end }]));
  return { set, retire, timeChanged };
}
// A saved plan with the given codes' old times written on its shifts (so a later change of the code's times leaves it alone).
// Returns null when nothing changes.
export function keepTimes(plan, timeChanged) {
  if (!plan || !Array.isArray(plan.shifts)) return null;
  let changed = false;
  const shifts = plan.shifts.map((s) => { const t = timeChanged.get(s.tpl); if (!t || s.start || s.end) return s; changed = true; return { ...s, start: t.start, end: t.end }; });
  return changed ? { ...plan, shifts } : null;
}
// A saved plan with renamed codes moved to their new code (CODE_RENAMES); shifts that end up on the same code are merged.
// Returns null when nothing changes.
export function renameCodes(plan, renames = CODE_RENAMES, floorCodes = FLOOR_CODES) {
  if (!plan || !Array.isArray(plan.shifts)) return null;
  // A Floor on O / E / N moves to FO / FE / FN (only the floor people; the others stay on the Operation code).
  const split = [];
  for (const s of plan.shifts) {
    const f = floorCodes[s.tpl], fl = (s.assign && s.assign.floor) || [];
    if (f && fl.length && !s.start && !s.end) { const rest = { ...s.assign }; delete rest.floor; split.push({ tpl: f, assign: { floor: fl } }); if (Object.values(rest).some((l) => (l || []).length)) split.push({ ...s, assign: rest }); }
    else split.push(s);
  }
  if (!split.some((s) => renames[s.tpl]) && split.length === plan.shifts.length && split.every((s, i) => s === plan.shifts.at(i))) return null;
  const out = [];
  for (const s of split) {
    const tpl = renames[s.tpl] || s.tpl, same = out.find((x) => x.tpl === tpl && !x.start && !x.end && !s.start && !s.end);
    if (!same) { out.push({ ...s, tpl, assign: JSON.parse(JSON.stringify(s.assign || {})) }); continue; }
    for (const [r, l] of Object.entries(s.assign || {})) same.assign[r] = [...new Set([...(same.assign[r] || []), ...(l || [])])];
  }
  return { ...plan, shifts: out };
}
// On the staff list for a day: active, and not past their last day (people who left keep their earlier weeks).
export const staffOn = (p, day) => !!p && p.status !== 'inactive' && !(p.lastDay && day && day > p.lastDay);
// Codes a person may be given in the planner: their team's codes (dealer codes for anyone who can deal), never retired ones.
export function codesFor(person, templates) {
  const roles = (person && person.roles) || [], dealer = roles.includes('dealer'), ops = roles.some((r) => r !== 'dealer');
  return (templates || []).filter((t) => t.open && !t.retired && (!t.team || (t.team === 'dealer' ? dealer : t.team === 'floor' ? roles.includes('floor') : ops)));
}
export const settingsOf = (s) => ({ ...DEFAULT_SETTINGS, ...(s || {}), roles: (s && Array.isArray(s.roles) && s.roles.length ? s.roles : DEFAULT_ROLES) });
export const lc = (s) => String(s || '').trim().toLowerCase();
export const toMin = (t) => { const m = String(t || '').match(/^(\d{1,2}):(\d{2})$/); return m ? +m[1] * 60 + +m[2] : null; };
export const hoursOf = (start, end) => { const a = toMin(start), b = toMin(end); if (a == null || b == null) return 0; return ((b - a + 1440) % 1440 || 1440) / 60; };
export const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
export const weekday = (d) => new Date(d + 'T00:00:00Z').getUTCDay();
export const mondayOf = (d) => addDays(d, -((weekday(d) + 6) % 7));
export const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

// A shift's times, tables and needs, with the template filled in.
export function shiftInfo(shift, templates, settings, dayType = 'regular') {
  const S = settingsOf(settings), t = (templates || []).find((x) => x.id === shift.tpl) || {};
  const start = shift.start || t.start || '18:00', end = shift.end || t.end || '02:00';
  const tables = shift.tables != null ? +shift.tables : +(t.tablesBy && t.tablesBy[dayType] != null ? t.tablesBy[dayType] : t.tables || 0);
  const need = {};
  for (const r of S.roles) need[r.id] = 0;
  Object.assign(need, t.need || {});
  if (!(t.need && t.need.dealer != null)) need.dealer = tables > 0 ? tables + (+S.dealerExtra || 0) : 0;
  const open = !!t.open; // a time-slot code (E, N, DS…): no fixed headcount, coverage is checked hour by hour
  if (open && !shift.need) for (const k of Object.keys(need)) need[k] = 0;
  if (shift.need) for (const [k, v] of Object.entries(shift.need)) if (v !== '' && v != null) need[k] = Math.max(0, +v || 0);
  // Mins and ends in minutes from the business day start (10:00), so 02:00 sorts after 18:00.
  const rel = (m) => (m - 600 + 1440) % 1440;
  const a = rel(toMin(start)), b = a + hoursOf(start, end) * 60;
  return { name: shift.name || t.name || shift.tpl || 'Shift', code: shift.tpl, start, end, tables, need, open, tbc: !!t.tbc, hours: hoursOf(start, end), from: a, to: b };
}

// Templates that run on a day type, as a fresh plan.
export function newPlan(dayType, templates) {
  if (dayType === 'closed') return { type: 'closed', shifts: [] };
  const shifts = (templates || []).filter((t) => !t.open).filter((t) => t.tablesBy ? t.tablesBy[dayType] != null : (t.dayTypes || ['regular', 'busy', 'tournament']).includes(dayType))
    .sort((a, b) => (toMin(a.start) - 600 + 1440) % 1440 - (toMin(b.start) - 600 + 1440) % 1440) // in time order from 10:00
    .map((t) => ({ tpl: t.id, assign: {} }));
  return { type: dayType, shifts };
}

const findPerson = (people, name) => (people || []).find((p) => lc(p.name) === lc(name));
export const canDo = (p, role) => !!p && Array.isArray(p.roles) && p.roles.includes(role);

// Why someone cannot (block) or should not (warn) work a day.
export function availability(p, day, leaves) {
  if (!p) return { block: 'Not in the staff list' };
  if (p.status === 'inactive') return { block: 'Inactive' };
  const l = (leaves || []).filter((x) => lc(x.name) === lc(p.name) && x.from <= day && x.to >= day && x.status !== 'rejected');
  if (l.some((x) => x.status === 'approved')) return { block: 'On leave' };
  if (Array.isArray(p.fixedOff) && p.fixedOff.includes(weekday(day))) return { warn: 'Usual day off (' + WD[weekday(day)] + ')' };
  if (l.length) return { warn: 'Leave requested (pending)' };
  return {};
}

// Who works which shifts on a day: name (lower) → [{shift index, role, from, to, hours}]
export function workMap(plan, templates, settings) {
  const m = new Map();
  if (!plan || plan.type === 'closed') return m;
  (plan.shifts || []).forEach((s, i) => {
    const info = shiftInfo(s, templates, settings, plan.type);
    for (const [role, names] of Object.entries(s.assign || {})) for (const n of names || []) {
      const k = lc(n); if (!k) continue;
      if (!m.has(k)) m.set(k, []);
      m.get(k).push({ i, role, from: info.from, to: info.to, hours: info.hours, name: n });
    }
  });
  return m;
}
// Hours a person works on a day: overlapping shifts count once.
export function dayHours(slots) {
  const iv = slots.map((s) => [s.from, s.to]).sort((a, b) => a[0] - b[0]); let total = 0, cur = null;
  for (const [a, b] of iv) { if (!cur || a > cur[1]) { if (cur) total += cur[1] - cur[0]; cur = [a, b]; } else cur[1] = Math.max(cur[1], b); }
  if (cur) total += cur[1] - cur[0];
  return total / 60;
}

// Problems on one day: short / over staffed, wrong skill, on leave, double booked.
export function checkDay(day, plan, ctx) {
  const { templates, settings, people, leaves } = ctx, S = settingsOf(settings), out = [];
  if (!plan || plan.type === 'closed') return out;
  const roleName = (id) => (S.roles.find((r) => r.id === id) || { name: id }).name;
  (plan.shifts || []).forEach((s, i) => {
    const info = shiftInfo(s, templates, settings, plan.type);
    for (const [role, n] of Object.entries(info.need)) {
      if (info.open) break;
      const have = ((s.assign || {})[role] || []).filter(Boolean).length;
      if (have < n) out.push({ level: 'error', shift: i, role, text: `${info.name}: ${roleName(role)} short ${n - have} (${have}/${n})` });
      else if (have > n) out.push({ level: 'warn', shift: i, role, text: `${info.name}: ${roleName(role)} over by ${have - n} (${have}/${n})` });
    }
    for (const [role, names] of Object.entries(s.assign || {})) for (const name of names || []) {
      const p = findPerson(people, name), a = availability(p, day, leaves);
      if (a.block) out.push({ level: 'error', shift: i, role, name, text: `${name}: ${a.block}` });
      else if (a.warn) out.push({ level: 'warn', shift: i, role, name, text: `${name}: ${a.warn}` });
      if (p && !canDo(p, role)) out.push({ level: 'warn', shift: i, role, name, text: `${name} is not marked as ${roleName(role)}` });
    }
  });
  for (const g of hourGaps(plan, ctx)) out.push({ level: 'error', role: g.role, hour: true, text: `No ${roleName(g.role)} ${g.label}` });
  for (const [, slots] of workMap(plan, templates, settings)) {
    for (let a = 0; a < slots.length; a++) for (let b = a + 1; b < slots.length; b++) {
      const x = slots[a], y = slots[b];
      if (x.i === y.i) out.push({ level: 'error', name: x.name, text: `${x.name} is in ${shiftInfo(plan.shifts[x.i], templates, settings, plan.type).name} twice (${roleName(x.role)} + ${roleName(y.role)})` });
      else if (x.from < y.to && y.from < x.to) out.push({ level: 'warn', name: x.name, text: `${x.name} works two shifts that overlap` });
    }
  }
  return out;
}

// Per-person totals over a run of days (plans keyed by day), with long streaks and too many hours flagged.
export function personTotals(days, plans, ctx, before = {}) {
  const { templates, settings, people } = ctx, S = settingsOf(settings), res = new Map();
  for (const p of people || []) res.set(lc(p.name), { name: p.name, days: 0, hours: 0, byRole: {}, streak: 0, maxStreak: 0, worked: [] });
  // Days worked just before the range count toward the streak.
  const prev = Object.keys(before).sort();
  for (const p of res.values()) { let s = 0; for (let k = prev.length - 1; k >= 0; k--) { if (workMap(before[prev[k]], templates, settings).has(lc(p.name))) s++; else break; } p.streak = s; p.maxStreak = s; }
  for (const d of days) {
    const wm = workMap(plans[d], templates, settings);
    for (const p of res.values()) {
      const slots = wm.get(lc(p.name));
      if (slots) { p.days++; p.hours += dayHours(slots); p.worked.push(d); for (const s of slots) p.byRole[s.role] = (p.byRole[s.role] || 0) + 1; p.streak++; p.maxStreak = Math.max(p.maxStreak, p.streak); }
      else p.streak = 0;
    }
  }
  for (const p of res.values()) {
    p.hours = Math.round(p.hours * 10) / 10; p.warn = [];
    if (p.maxStreak > S.maxDaysInRow) p.warn.push(`${p.maxStreak} days in a row (max ${S.maxDaysInRow})`);
    if (days.length <= 7 && p.hours > S.maxWeekHours) p.warn.push(`${p.hours} h this week (max ${S.maxWeekHours})`);
  }
  return [...res.values()];
}

// Fill the empty places on each day with available people who have the skill, spreading the work evenly.
// Keeps everything already assigned. Returns { plans, unfilled:[{day, text}] }.
export function autoFill(days, plans, ctx, before = {}) {
  const { templates, settings, people, leaves } = ctx, S = settingsOf(settings);
  const out = JSON.parse(JSON.stringify(plans)), unfilled = [];
  const active = (people || []).filter((p) => p.status !== 'inactive' && !(p.lastDay && days.at(0) > p.lastDay));
  const load = new Map(active.map((p) => [lc(p.name), 0]));
  const streak = new Map(active.map((p) => [lc(p.name), 0]));
  const prev = Object.keys(before).sort();
  for (const p of active) { let s = 0; for (let k = prev.length - 1; k >= 0; k--) { if (workMap(before[prev[k]], templates, settings).has(lc(p.name))) s++; else break; } streak.set(lc(p.name), s); }
  for (const d of days) for (const [k, slots] of workMap(out[d], templates, settings)) if (load.has(k)) load.set(k, load.get(k) + dayHours(slots));
  for (const d of days) {
    const plan = out[d];
    if (!plan || plan.type === 'closed') { for (const p of active) streak.set(lc(p.name), 0); continue; }
    // Scarce roles first (fewest people can do them), then the shifts in time order.
    const order = [];
    plan.shifts.forEach((s, i) => { const info = shiftInfo(s, templates, settings, plan.type); for (const [role, n] of Object.entries(info.need)) if (n > 0) order.push({ i, role, n, info }); });
    const skilled = (role) => active.filter((p) => canDo(p, role)).length;
    order.sort((a, b) => skilled(a.role) - skilled(b.role) || a.info.from - b.info.from);
    for (const { i, role, n, info } of order) {
      const s = plan.shifts[i]; s.assign = s.assign || {}; const list = (s.assign[role] = (s.assign[role] || []).filter(Boolean));
      while (list.length < n) {
        const wm = workMap(plan, templates, settings);
        const cands = active.filter((p) => {
          if (!canDo(p, role)) return false;
          const a = availability(p, d, leaves); if (a.block || a.warn) return false;
          if ((wm.get(lc(p.name)) || []).some((x) => x.i === i || (x.from < info.to && info.from < x.to))) return false;
          if (!wm.has(lc(p.name)) && streak.get(lc(p.name)) >= S.maxDaysInRow) return false;
          return true;
        });
        if (!cands.length) { unfilled.push({ day: d, text: `${info.name}: ${(S.roles.find((r) => r.id === role) || { name: role }).name} short ${n - list.length}` }); break; }
        cands.sort((a, b) => (a.roles[0] === role ? 0 : 1) - (b.roles[0] === role ? 0 : 1) || load.get(lc(a.name)) - load.get(lc(b.name)) || a.roles.length - b.roles.length || a.name.localeCompare(b.name));
        const pick = cands[0]; list.push(pick.name); load.set(lc(pick.name), load.get(lc(pick.name)) + info.hours);
      }
    }
    const wm = workMap(plan, templates, settings);
    for (const p of active) streak.set(lc(p.name), wm.has(lc(p.name)) ? streak.get(lc(p.name)) + 1 : 0);
  }
  return { plans: out, unfilled };
}

// Suggested tables for a shift from history: the busiest average hour inside the shift, rounded.
export function suggestTables(byWeekdayRow, startHour, info) {
  if (!Array.isArray(byWeekdayRow)) return null;
  const a = Math.floor(info.from / 60), b = Math.ceil(info.to / 60); let max = 0;
  for (let h = a; h < Math.min(b, 24); h++) max = Math.max(max, byWeekdayRow[h] || 0);
  return Math.round(max);
}

// ---------- Hour by hour ----------
export const hourLabel = (rel) => String((Math.floor(rel / 60) + 10) % 24).padStart(2, '0') + ':' + String(rel % 60).padStart(2, '0'); // minutes after 10:00 → clock
// Actual hours typed in Today: marks[name].work = { <shift code>: { start, end } } ("HH:MM"). Kept per shift code, so a
// person moved to another code in the planner goes back to that code's planned hours. Returns null when none (or not usable).
export function actualOf(marks, name, code) {
  const k = Object.keys(marks || {}).find((n) => lc(n) === lc(name)), w = k && marks[k] && marks[k].work && marks[k].work[code];
  const a = w ? toMin(w.start) : null, b = w ? toMin(w.end) : null; if (a == null || b == null) return null;
  const from = (a - 600 + 1440) % 1440; return { start: w.start, end: w.end, from, to: from + hoursOf(w.start, w.end) * 60 };
}
// With ctx.marks (the day's attendance), a bar shows the actual hours; plannedStart / plannedEnd keep the plan, and full is
// when the planned number of hours is reached (time after that is overtime).
// Everyone's bars for a day: [{name, role, code, from, to, start, end}] sorted by role order then start.
export function timeline(plan, ctx) {
  const { templates, settings } = ctx, S = settingsOf(settings), out = [];
  if (!plan || plan.type === 'closed') return out;
  (plan.shifts || []).forEach((s) => {
    const info = shiftInfo(s, templates, settings, plan.type);
    for (const [role, names] of Object.entries(s.assign || {})) for (const n of names || []) if (n) {
      const w = ctx.marks ? actualOf(ctx.marks, n, info.code) : null, t = w || info;
      out.push({ name: n, role, code: info.code, label: info.open ? info.code : info.name, from: t.from, to: t.to, start: t.start, end: t.end, tbc: info.tbc, ...(w ? { actual: true, plannedStart: info.start, plannedEnd: info.end, full: w.from + info.hours * 60 } : {}) });
    }
  });
  const order = (r) => { const i = S.roles.findIndex((x) => x.id === r); return i < 0 ? 99 : i; };
  return out.sort((a, b) => order(a.role) - order(b.role) || a.from - b.from || a.name.localeCompare(b.name));
}
// People of each role working in each hour (index 0 = 10:00–11:00). A person counts in an hour they work any part of.
export function coverage(plan, ctx) {
  const S = settingsOf(ctx.settings), cov = {};
  for (const r of S.roles) cov[r.id] = Array.from({ length: 24 }, () => []);
  for (const b of timeline(plan, ctx)) for (let h = 0; h < 24; h++) if (b.from < (h + 1) * 60 && b.to > h * 60) { (cov[b.role] = cov[b.role] || Array.from({ length: 24 }, () => []))[h].push(b.name); }
  return cov;
}
// Hours when dealers are working but a role is below its hourly minimum, merged into ranges.
export function hourGaps(plan, ctx) {
  const S = settingsOf(ctx.settings), min = S.hourlyMin || {}, cov = coverage(plan, ctx), out = [];
  if (!cov.dealer) return out;
  for (const [role, n] of Object.entries(min)) {
    if (!(n > 0) || !cov[role]) continue;
    let start = null;
    for (let h = 0; h <= 24; h++) {
      const gap = h < 24 && cov.dealer[h].length > 0 && cov[role][h].length < n;
      if (gap && start == null) start = h;
      if (!gap && start != null) { out.push({ role, from: start, to: h, label: `${hourLabel(start * 60)}–${hourLabel(h * 60)}` }); start = null; }
    }
  }
  return out;
}
// Put a person on one shift code for a day (or off with ''), as their main role. Returns the new plan.
export function setPersonShift(plan, person, code, templates) {
  // A code can fix the role (AFM, AFM-A … = Acting Floor): whoever takes it works that role that day.
  const tpl = (templates || []).find((t) => t.id === code) || {};
  // An Operation-team code for a dealer who can also do another job (Wilmer: dealer + floor) means that other job:
  // e.g. Wilmer on E when Cey is off is the acting Floor for the actual hours of E.
  const roles = person.roles || [], other = roles.find((r) => r !== 'dealer');
  const role = tpl.role || (tpl.team === 'ops' && roles[0] === 'dealer' && other ? other : roles[0]) || 'floor';
  const p = JSON.parse(JSON.stringify(plan || { type: 'regular', shifts: [] })), k = lc(person.name);
  for (const s of p.shifts || []) for (const r of Object.keys(s.assign || {})) s.assign[r] = (s.assign[r] || []).filter((n) => lc(n) !== k);
  p.shifts = (p.shifts || []).filter((s) => !((templates || []).find((t) => t.id === s.tpl) || {}).open || Object.values(s.assign || {}).some((l) => l.length) || s.tpl === code);
  if (code) {
    let s = p.shifts.find((x) => x.tpl === code);
    if (!s) { s = { tpl: code, assign: {} }; p.shifts.push(s); }
    s.assign[role] = [...(s.assign[role] || []), person.name];
  }
  return p;
}
// A person's shift code on a day ('' = off).
export function personCode(plan, name) {
  for (const s of (plan && plan.shifts) || []) for (const l of Object.values(s.assign || {})) if ((l || []).some((n) => lc(n) === lc(name))) return s.tpl;
  return '';
}

// ---------- Excel / Google Sheets paste ----------
// Header row: the first row with two or more dates (12/1, 2026-12-01, Dec 1…). Each later row: the cell that names a person
// (name or alias) and one shift code per date column. Codes that are not shifts (OFF, -, empty…) mean off.
// A main role guessed from the DEPT column of the Excel schedule.
export function roleFromDept(dept) {
  const d = String(dept || '');
  if (/dealer/i.test(d)) return ['dealer'];
  if (/cage|cashier/i.test(d)) return ['cage'];
  if (/service|fnb|f&b/i.test(d)) return ['service'];
  if (/admin|recep/i.test(d)) return ['reception', 'floor'];
  if (/floor|mgr|manager|sup/i.test(d)) return ['floor'];
  return ['floor'];
}
// today (YYYY-MM-DD), if given: a date typed without a year (12/16) that is more than half a year back is taken as next year.
export function parseSheet(rows, people, templates, year, today) {
  const dateOf = (v) => { const s = String(v || '').trim(); let m;
    if ((m = s.match(/(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/))) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
    if ((m = s.match(/^(?:[A-Za-z]{3}\s+)?(\d{1,2})[/.](\d{1,2})$/))) { let d = `${year}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`; if (today && Date.parse(today) - Date.parse(d) > 183 * 864e5) d = `${year + 1}` + d.slice(4); return d; }
    return null; };
  rows = rows.filter((r) => r.some((c) => String(c).trim()));
  const hi = rows.findIndex((r) => r.filter(dateOf).length >= 2);
  if (hi < 0) throw new Error('No dates found. Copy the table with its date row (e.g. 12/1, 12/2 …).');
  const cols = rows[hi].map(dateOf), days = cols.filter(Boolean);
  // A weekday row next to the date row (fri, sat …) that does not match the dates: usually the wrong year.
  const wdOf = (v) => { const m = String(v == null ? '' : v).trim().match(/^(sun|mon|tue|wed|thu|fri|sat)[a-z]*\.?$/i); return m ? WD.findIndex((w) => lc(w) === lc(m[1])) : -1; };
  const wr = [rows[hi - 1], rows[hi + 1]].find((r) => r && cols.filter((d, i) => d && wdOf(r[i]) >= 0).length >= 2);
  const weekdayOff = wr ? cols.map((d, i) => (d && wdOf(wr[i]) >= 0 && wdOf(wr[i]) !== weekday(d) ? { day: d, text: String(wr[i]).trim() } : null)).filter(Boolean) : [];
  const names = new Map(); for (const p of people) for (const n of [p.name, ...(p.aliases || [])]) if (n) names.set(lc(n), p);
  const codes = new Map((templates || []).map((t) => [lc(t.id), t.id]));
  // An old code that was renamed (DD → D19) reads as its new code once the new one exists.
  for (const [o, n] of Object.entries(CODE_RENAMES)) if ((templates || []).some((t) => t.id === n) && (!codes.has(lc(o)) || (templates || []).some((t) => t.id === o && t.retired))) codes.set(lc(o), n);
  const retired = new Set((templates || []).filter((t) => t.retired).map((t) => t.id));
  const entries = [], unknownNames = [], unknownRows = [], unknownCodes = new Set(), oldCodes = new Set();
  for (const r of rows.slice(hi + 1)) {
    const ci = r.findIndex((c, i) => !cols[i] && names.has(lc(c)));
    if (ci < 0) { const label = r.filter((c, i) => !cols[i] && String(c).trim()).pop(); if (label && !/count|total/i.test(label) && r.some((c, i) => cols[i] && codes.has(lc(String(c == null ? '' : c).trim())))) { unknownNames.push(String(label).trim()); const li = r.findIndex((c, i) => !cols[i] && String(c).trim() === String(label).trim()); const dept = li > 0 ? String(r[li - 1] || '').trim() : ''; unknownRows.push({ name: String(label).trim(), dept, codes: cols.map((d, i) => d ? [d, codes.get(lc(String(r[i] == null ? '' : r[i]).trim())) || ''] : null).filter(Boolean) }); } continue; }
    const p = names.get(lc(r[ci]));
    cols.forEach((d, i) => { if (!d) return; const v = String(r[i] == null ? '' : r[i]).trim(), code = codes.get(lc(v)) || '';
      if (v && !code && !/^(off|-|–|—|x|休|rd|leave)$/i.test(v)) unknownCodes.add(v);
      if (code && retired.has(code)) oldCodes.add(code);
      entries.push({ person: p, day: d, code }); });
  }
  return { days: [...new Set(days)].sort(), weekdayOff, entries, unknownNames, unknownRows, unknownCodes: [...unknownCodes], oldCodes: [...oldCodes] };
}

// ---------- Staff time vs tables open ----------
// runs: [{table, from, to}] in minutes after 10:00. A table needs its dealers and the room needs its staff from
// the moment it opens until PREP minutes after it closes (closing down is not idle). There is no set-up time before
// an opening, also when a table reopens after a pause (rule from 16 Dec 2026).
// Idle = someone on duty while no table is open or closing down. Extra dealer = more dealers on than
// (tables needed + dealerExtra) while tables run. Absent people are left out.
export const PREP = 30;
export function usage(plan, ctx, runs, absent = []) {
  const S = settingsOf(ctx.settings), M = 1440, extraRule = +S.dealerExtra || 0;
  const open = new Uint8Array(M), need = new Uint8Array(M);
  // A table closed and reopened (PPM splits runs) is still one table: count each table once per minute.
  const byTable = new Map();
  for (const r of runs || []) {
    const k = r.table || '?'; if (!byTable.has(k)) byTable.set(k, { open: new Uint8Array(M), need: new Uint8Array(M) });
    const t = byTable.get(k), a = Math.max(0, Math.floor(r.from)), b = Math.min(M, Math.ceil(r.to));
    for (let m = a; m < b; m++) t.open[m] = 1;
    for (let m = a; m < Math.min(M, b + PREP); m++) t.need[m] = 1;
  }
  for (const t of byTable.values()) for (let m = 0; m < M; m++) { open[m] += t.open[m]; need[m] += t.need[m]; }
  const out = new Set((absent || []).map(lc));
  // Flexible people (e.g. a manager who comes and goes as needed) are left out of the usage numbers.
  const flex = new Set((ctx.people || []).filter((p) => p.flexible).map((p) => lc(p.name)));
  const bars = timeline(plan, ctx).filter((b) => !out.has(lc(b.name)) && !flex.has(lc(b.name)));
  const dealersOn = new Uint8Array(M), people = new Map();
  for (const b of bars) {
    const k = lc(b.name); if (!people.has(k)) people.set(k, { name: b.name, role: b.role, on: new Uint8Array(M) });
    const p = people.get(k);
    for (let m = Math.max(0, b.from); m < Math.min(M, b.to); m++) { if (!p.on[m] && b.role === 'dealer') dealersOn[m]++; p.on[m] = 1; }
  }
  const segs = (pred) => { const s = []; let st = null; for (let m = 0; m <= M; m++) { const v = m < M && pred(m); if (v && st == null) st = m; if (!v && st != null) { s.push([st, m]); st = null; } } return s; };
  const person = [...people.values()].map((p) => {
    const idle = segs((m) => p.on[m] && !need[m]);
    return { name: p.name, role: p.role, onMin: p.on.reduce((a, v) => a + v, 0), idleMin: idle.reduce((a, [x, y]) => a + y - x, 0), idle };
  });
  const extraDealer = new Uint8Array(M);
  for (let m = 0; m < M; m++) if (need[m]) extraDealer[m] = Math.max(0, dealersOn[m] - (need[m] + extraRule));
  const extraSegs = segs((m) => extraDealer[m] > 0).map(([a, b]) => ({ from: a, to: b, n: Math.max(...extraDealer.slice(a, b)) }));
  const tableMin = open.reduce((a, v) => a + v, 0);
  const staffMin = person.reduce((a, p) => a + p.onMin, 0), idleMin = person.reduce((a, p) => a + p.idleMin, 0);
  const extraDealerMin = extraDealer.reduce((a, v) => a + v, 0);
  return { open, need, dealersOn, extraDealer, extraSegs, person, tableMin, staffMin, idleMin, extraDealerMin,
    openSegs: segs((m) => open[m] > 0), prepSegs: segs((m) => need[m] > 0 && !open[m]) };
}
// Table runs from the API (unix seconds) → minutes after 10:00 of the business day.
export const runsToMinutes = (runs, start, now) => (runs || []).map((r) => ({ table: r.table_name, from: (r.opened_at - start) / 60, to: ((r.closed_at == null ? now : r.closed_at) - start) / 60, live: r.closed_at == null }))
  .filter((r) => r.to > 0 && r.from < 1440).map((r) => ({ ...r, from: Math.max(0, r.from), to: Math.min(1440, r.to) }));

// ---------- Overtime ----------
// Who may approve overtime. A supervisor records it on the day; the approver is picked, not signed in.
export const OT_APPROVERS = ['Geraldine', 'JOY'];
// Overtime = from the end of the person's last planned shift that day to the time they actually left (clock "HH:MM").
// When the actual hours were changed (ctx.marks), it starts once the planned number of hours is reached: a shift moved
// from 18:30–02:30 to 20:00–04:00 is no overtime.
export function overtimeOf(plan, ctx, name, until) {
  const bars = timeline(plan, ctx).filter((b) => lc(b.name) === lc(name));
  const u = toMin(until); if (!bars.length || u == null) return null;
  const end = Math.max(...bars.map((b) => b.full ?? b.to)), to = (u - 600 + 1440) % 1440;
  return { from: end, to: Math.max(end, to), minutes: Math.max(0, to - end) };
}

// Actual hours longer than planned with no overtime recorded up to that time: minutes (0 = nothing missing).
export function overtimeMissing(plan, ctx, name) {
  const bars = timeline(plan, ctx).filter((b) => b.actual && lc(b.name) === lc(name)); if (!bars.length) return 0;
  const last = bars.reduce((a, b) => (b.to > a.to ? b : a)), k = Object.keys(ctx.marks || {}).find((n) => lc(n) === lc(name)), ot = k && ctx.marks[k].ot;
  const x = ot ? overtimeOf(plan, ctx, name, ot.until) : null;
  return Math.max(0, last.to - (x && x.minutes ? x.to : last.full));
}
// Hours really worked on a day: actual hours where typed in, else the plan, plus recorded overtime; absent = 0.
export function workedHours(plan, ctx, name) {
  const k = Object.keys(ctx.marks || {}).find((n) => lc(n) === lc(name)), m = (k && ctx.marks[k]) || {};
  if (m.status === 'absent') return 0;
  const slots = timeline(plan, ctx).filter((b) => lc(b.name) === lc(name)).map((b) => ({ from: b.from, to: b.to }));
  const x = m.ot ? overtimeOf(plan, ctx, name, m.ot.until) : null; if (x && x.minutes) slots.push({ from: x.from, to: x.to });
  return slots.length ? dayHours(slots) : 0;
}

// ---------- Late ----------
// Minutes late = arrival (clock "HH:MM") after the start of the person's first planned shift that day (the plan, not the actual hours).
export function lateOf(plan, ctx, name, arrived) {
  const bars = timeline(plan, { ...ctx, marks: null }).filter((b) => lc(b.name) === lc(name));
  const a = toMin(arrived); if (!bars.length || a == null) return null;
  const start = Math.min(...bars.map((b) => b.from)), at = (a - 600 + 1440) % 1440;
  return { start: bars.find((b) => b.from === start).start, minutes: Math.max(0, at - start) };
}

// ---------- Tables PPM does not record (tournaments) ----------
// A day plan may carry extraTables: [{name, start:'HH:MM', end:'HH:MM'}], typed in by a supervisor.
// They count like PPM tables: dealers needed, set-up / close-down, idle time.
export function extraRuns(plan) {
  return ((plan && plan.extraTables) || []).map((t) => {
    const a = toMin(t.start), b = toMin(t.end); if (a == null || b == null) return null;
    const from = (a - 600 + 1440) % 1440, to = from + (((b - a + 1440) % 1440) || 1440);
    return { table: t.name || 'Tournament', from, to: Math.min(1440, to), extra: true };
  }).filter(Boolean);
}
export const extraHours = (plan) => Math.round(extraRuns(plan).reduce((s, r) => s + r.to - r.from, 0) / 6) / 10;

// ---------- Excel template ----------
// The schedule as rows for xlsx.js writeXlsx: title, weekday row, date row, one row per person (Dept, Name, a code per day),
// a head count, and a second sheet with the codes. Days already planned show OFF for whoever is not working. The planner's Excel upload reads the same layout back.
export const CODE_FILL = { FO: '#6FBF86', FE: '#5DAFC8', FN: '#D49494', O: '#9BD3A8', A: '#F8E08E', E: '#8CC9DC', N: '#E7B7B7', D13: '#C6E9CF', D14: '#C6E9CF', D15: '#BFE0F7', D17: '#FDE9B0', D18: '#F3E2C7', D19: '#E3D3F2', D20: '#D9D2F0', D21: '#F6C8B5' };
export function scheduleTemplate({ days, people, plans, templates, settings }) {
  const S = settingsOf(settings), codes = (templates || []).filter((t) => t.open && !t.retired);
  const roleOrder = (p) => { const r = (p.roles || [])[0]; return r === 'dealer' ? 100 : Math.max(0, S.roles.findIndex((x) => x.id === r)); };
  const list = (people || []).filter((p) => staffOn(p, days.at(0)) || days.some((d) => plans && plans[d] && personCode(plans[d], p.name))).slice().sort((a, b) => roleOrder(a) - roleOrder(b) || a.name.localeCompare(b.name));
  const roleName = (id) => (S.roles.find((r) => r.id === id) || { name: id || '' }).name;
  const last = 2 + days.length - 1, col = (i) => { let s = ''; i++; while (i) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; };
  const first = 4, end = first + list.length - 1;
  const rows = [
    [{ v: `Everest staff schedule · ${days[0]} to ${days[days.length - 1]}`, s: 6 }],
    [{ v: 'Dept', s: 1 }, { v: 'Name', s: 1 }, ...days.map((d) => ({ v: WD[weekday(d)], s: 1 }))],
    [{ v: '', s: 1 }, { v: '', s: 1 }, ...days.map((d) => ({ day: d, s: 2 }))],
    ...list.map((p) => [{ v: roleName((p.roles || [])[0]), s: 5 }, { v: p.name, s: 4 }, ...days.map((d) => ({ v: plans && plans[d] ? personCode(plans[d], p.name) || 'OFF' : '', s: 3 }))]),
    [{ v: 'Head count', s: 7 }, null, ...days.map((_, i) => { const c = col(2 + i), r = `${c}${first}:${c}${end}`; return { f: `COUNTA(${r})-COUNTIF(${r},"OFF")-COUNTIF(${r},"-")`, s: 8 }; })],
  ];
  // Shift times under the schedule, so codes are not mixed up: one row per code with its time and a bar on an hour grid.
  // Only columns A–B hold text; the bar cells are empty (colour only), so an upload never reads them as shifts.
  const H0 = 12, HN = 18; // 12:00 → 06:00
  const covers = (t, h) => { const a = (toMin(t.start) - H0 * 60 + 1440) % 1440, b = a + hoursOf(t.start, t.end) * 60; return a < (h + 1) * 60 && b > h * 60; };
  const teamOrder = (t) => (t.team === 'floor' ? 0 : t.team === 'dealer' ? 2 : 1);
  const guide = codes.slice().sort((a, b) => teamOrder(a) - teamOrder(b) || (toMin(a.start) - H0 * 60 + 1440) % 1440 - (toMin(b.start) - H0 * 60 + 1440) % 1440);
  rows.push([], [{ v: 'Shift times · check before typing a code', s: 7 }],
    [{ v: 'Code', s: 1 }, { v: 'Time', s: 1 }, ...Array.from({ length: HN }, (_, h) => ({ v: String((H0 + h) % 24).padStart(2, '0'), s: 1 }))],
    ...guide.map((t) => [{ v: t.id, s: 3, ...(CODE_FILL[t.id] ? { fill: CODE_FILL[t.id] } : {}) }, { v: `${t.start}–${t.end}  ${t.name}`, s: 5 }, ...Array.from({ length: HN }, (_, h) => covers(t, h) ? { v: '', fill: CODE_FILL[t.id] || '#C9D3DF' } : { v: '', s: 5 })]),
    [{ v: 'OFF', s: 3 }, { v: 'Day off (or leave the cell empty)', s: 5 }],
    [{ v: 'Day changes (acting Floor, swaps, absent) are made in the staffing system on the day, not in this file.', s: 0 }]);
  const area = `C${first}:${col(last)}${end}`;
  const legend = [
    [{ v: 'Shift codes', s: 6 }],
    [{ v: 'Code', s: 1 }, { v: 'Team', s: 1 }, { v: 'Time', s: 1 }, { v: 'Meaning', s: 1 }],
    ...codes.map((t) => [{ v: t.id, s: 3 }, { v: (TEAMS.find((x) => x.id === t.team) || { name: '' }).name, s: 5 }, { v: `${t.start} - ${t.end}`, s: 5 }, { v: t.name, s: 5 }]),
    [{ v: 'OFF', s: 3 }, { v: '', s: 5 }, { v: '', s: 5 }, { v: 'Day off (an empty cell is also a day off)', s: 5 }],
    [],
    [{ v: 'How to use', s: 7 }],
    ['1. Type one code per person per day on the Schedule sheet (or pick it from the list in the cell).'],
    ['2. Keep the date row and the Name column as they are. Names must match the Staff list in the staffing system.'],
    ['3. In the staffing system: Planner → Upload Excel, choose this file, check the summary, save.'],
    ['4. Changes on the day (acting Floor, swaps, someone absent) are made in Today, not in this file.'],
  ];
  return [
    { name: 'Schedule', rows, widths: [150, 280, ...Array.from({ length: Math.max(days.length, 18) }, () => 52)], freeze: { cols: 2, rows: 3 },
      lists: [{ sqref: area, values: [...codes.map((t) => t.id), 'OFF'] }],
      colors: codes.filter((t) => CODE_FILL[t.id]).map((t) => ({ sqref: area, value: t.id, fill: CODE_FILL[t.id] })) },
    { name: 'Codes', rows: legend, widths: [70, 130, 120, 330] },
  ];
}
