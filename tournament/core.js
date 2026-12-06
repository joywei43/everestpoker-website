// Everest tournament rules, shared by the tournament pages, the TV display and the API (backend/tournament.mjs).
// Pure functions only: no DOM, no database. Money is whole pesos. Times are milliseconds.

/* ---------------- ITM templates ---------------- */
// The paid-places base is Buy-ins + Rebuys (add-ons do not count). Example: 15% of (50 buy-ins + 50 rebuys) = 15 places.
export const ITM_TEMPLATES = [
  { id: 'p7', name: '7% · round up', pct: 7, round: 'up' },
  { id: 'p10', name: '10% · round up', pct: 10, round: 'up' },
  { id: 'p12', name: '12% · round up', pct: 12, round: 'up' },
  { id: 'p15', name: '15% · round down', pct: 15, round: 'down' },
  { id: 'custom', name: 'Fixed number of places' },
];

export function paidPlaces(entries, itm = {}) {
  const n = Math.max(0, Math.floor(Number(entries) || 0));
  if (!n) return 0;
  const min = Math.max(1, Math.floor(Number(itm.min) || 1));
  if (itm.template === 'custom') return Math.min(n, Math.max(1, Math.floor(Number(itm.places) || 1)));
  const t = ITM_TEMPLATES.find((x) => x.id === itm.template) || ITM_TEMPLATES[1];
  const x = Math.round(n * t.pct / 100 * 1e6) / 1e6; // 0.07 × 100 = 7.000000000000001 must stay 7
  const p = t.round === 'down' ? Math.floor(x) : Math.ceil(x);
  return Math.min(n, Math.max(min, p));
}

// Percent of the prize pool per place: weight 1/place, places 10+ in groups of three that share one amount,
// one decimal, and whatever the rounding leaves goes to first place. Always adds up to 100.
export function payoutPercents(places) {
  const P = Math.max(0, Math.floor(Number(places) || 0));
  if (!P) return [];
  const w = Array.from({ length: P }, (_, i) => 1 / (i + 1));
  for (let i = 9; i < P; i += 3) {
    const g = [];
    for (let j = i; j < Math.min(i + 3, P); j++) g.push(j);
    const avg = g.reduce((s, j) => s + w[j], 0) / g.length;
    for (const j of g) w[j] = avg;
  }
  const sum = w.reduce((s, v) => s + v, 0);
  const pct = w.map((v) => Math.round(v / sum * 1000) / 10);
  pct[0] = Math.round((pct[0] + 100 - pct.reduce((s, v) => s + v, 0)) * 10) / 10;
  return pct;
}

// Peso amounts per place, each rounded down to the unit (₱100 by default); the leftover goes to first place.
export function payoutAmounts(pool, places, unit = 100) {
  const P = Math.max(0, Math.floor(Number(places) || 0));
  const total = Math.max(0, Math.floor(Number(pool) || 0));
  if (!P || !total) return Array(P).fill(0);
  const u = Math.max(1, Math.floor(Number(unit) || 1));
  const amounts = payoutPercents(P).map((p) => Math.floor(total * p / 100 / u) * u);
  amounts[0] += total - amounts.reduce((s, v) => s + v, 0);
  return amounts;
}

// Players who bust in the same hand share the places they cover: each gets the average, the best of them any leftover peso.
export function tieShares(amounts, from, to) {
  const list = [];
  for (let p = from; p <= to; p++) list.push(Number(amounts[p - 1]) || 0);
  const total = list.reduce((s, v) => s + v, 0), k = list.length;
  if (!k) return [];
  const each = Math.floor(total / k), out = Array(k).fill(each);
  out[0] += total - each * k;
  return out;
}

/* ---------------- Prize pool ---------------- */
// mode normal: the pool is what players put in; guaranteed: at least the guarantee (the difference is overlay);
// manual: a fixed pool whatever comes in.
export function prizePool(prize = {}, contributions = 0) {
  const c = Math.max(0, Math.floor(Number(contributions) || 0));
  const mode = prize.mode || 'normal';
  let pool = c;
  if (mode === 'guaranteed') pool = Math.max(c, Math.floor(Number(prize.guarantee) || 0));
  if (mode === 'manual') pool = Math.max(0, Math.floor(Number(prize.manual) || 0));
  return { pool, contributions: c, overlay: pool - c };
}

/* ---------------- Blind clock ---------------- */
export const itemMs = (l) => Math.max(1, Math.round((Number(l && l.minutes) || 0) * 60000));
// Level numbers count levels only, breaks are "Break 1", "Break 2".
export function itemLabel(levels, idx) {
  let lv = 0, br = 0;
  for (let i = 0; i <= idx && i < levels.length; i++) if (levels[i].type === 'break') br++; else lv++;
  const it = levels[idx];
  return !it ? '' : it.type === 'break' ? `Break ${br}` : `Level ${lv}`;
}
export const blindsText = (l) => !l ? '' : l.type === 'break' ? 'BREAK' : `${fmt(l.sb)} / ${fmt(l.bb)}${Number(l.ante) ? ' / ' + fmt(l.ante) : ''}`;

// Where the clock is at `now`. A running clock moves on through the levels by itself, so the TV keeps going
// even when nobody has the director page open.
export function clockAt(levels, clock, now) {
  const L = Array.isArray(levels) ? levels : [];
  const c = clock || {};
  let idx = Math.min(Math.max(0, Math.floor(Number(c.idx) || 0)), Math.max(0, L.length - 1));
  if (!L.length) return { idx: 0, remaining: 0, running: false, started: !!c.startedAt, ended: false };
  let remaining, running = !!c.running, ended = false;
  if (running && Number.isFinite(c.endsAt)) {
    remaining = c.endsAt - now;
    while (remaining <= 0 && idx < L.length - 1) { idx++; remaining += itemMs(L[idx]); }
    if (remaining <= 0) { remaining = 0; running = false; ended = true; }
  } else {
    remaining = Number.isFinite(c.remaining) ? Math.max(0, c.remaining) : itemMs(L[idx]);
    running = false;
  }
  return { idx, remaining, running, started: !!c.startedAt, ended };
}

// Director buttons. Returns the new stored clock.
export function clockAction(levels, clock, action, now, arg) {
  const L = Array.isArray(levels) ? levels : [];
  const at = clockAt(L, clock, now), last = Math.max(0, L.length - 1);
  const keep = (idx, remaining, running) => ({
    idx, running, startedAt: (clock && clock.startedAt) || (running ? now || 1 : null),
    remaining: running ? null : remaining, endsAt: running ? now + remaining : null,
  });
  const dur = (i) => (L[i] ? itemMs(L[i]) : 0);
  switch (action) {
    case 'start': return keep(at.idx, at.remaining > 0 ? at.remaining : dur(at.idx), true);
    case 'pause': return keep(at.idx, at.remaining, false);
    case 'next': { const i = Math.min(at.idx + 1, last); return keep(i, dur(i), at.running); }
    case 'prev': { const i = Math.max(at.idx - 1, 0); return keep(i, dur(i), at.running); }
    case 'goto': { const i = Math.min(Math.max(0, Math.floor(Number(arg) || 0)), last); return keep(i, dur(i), at.running); }
    case 'reset': return keep(at.idx, dur(at.idx), at.running);
    case 'add': return keep(at.idx, Math.max(1000, at.remaining + Math.round(Number(arg) || 0) * 1000), at.running);
    case 'set': return keep(at.idx, Math.max(1000, Math.round(Number(arg) || 0) * 1000), at.running);
    case 'restart': return { idx: 0, running: false, startedAt: null, remaining: dur(0), endsAt: null };
    default: throw new Error('Unknown clock action');
  }
}

// Time until the next break starts (0 during a break, null when no break is left).
export function nextBreakIn(levels, at) {
  if (!levels[at.idx] || levels[at.idx].type === 'break') return levels[at.idx] ? 0 : null;
  let t = at.remaining;
  for (let i = at.idx + 1; i < levels.length; i++) { if (levels[i].type === 'break') return t; t += itemMs(levels[i]); }
  return null;
}

// Late registration closes at the END of item lateRegIdx (-1 = closes when the clock starts).
export function regOpen(levels, cfg, at) {
  if (cfg.regClosed) return false;
  if (!at.started) return true;
  const L = Number.isInteger(cfg.lateRegIdx) ? cfg.lateRegIdx : -1;
  if (L < 0) return false;
  if (at.idx < L) return true;
  return at.idx === L && at.remaining > 0 && !at.ended;
}
export function lateRegLeft(levels, cfg, at) {
  if (!regOpen(levels, cfg, at)) return 0;
  const L = cfg.lateRegIdx;
  if (!at.started) { let t = 0; for (let i = 0; i <= L && i < levels.length; i++) t += itemMs(levels[i]); return L < 0 ? null : t; }
  let t = at.remaining;
  for (let i = at.idx + 1; i <= L && i < levels.length; i++) t += itemMs(levels[i]);
  return t;
}

/* ---------------- Tables and seats ---------------- */
// tables: [{ name, seats, open }] in breaking order (the LAST open table breaks first).
// players: [{ id, table, seat }] — active players only.
export function seatMap(tables, players) {
  const m = new Map(tables.map((t) => [t.name, new Map()]));
  for (const p of players) if (m.has(p.table) && p.seat) m.get(p.table).set(p.seat, p);
  return m;
}
const freeSeats = (t, taken) => { const out = []; for (let s = 1; s <= t.seats; s++) if (!taken.has(s)) out.push(s); return out; };
const pick = (list, rand) => list[Math.min(list.length - 1, Math.floor(rand() * list.length))];

// A new player: a random free seat at one of the open tables with the fewest players.
export function assignSeat(tables, players, rand = Math.random, except = []) {
  const map = seatMap(tables, players);
  const cand = tables.filter((t) => t.open && !except.includes(t.name) && freeSeats(t, map.get(t.name)).length);
  if (!cand.length) return null;
  const min = Math.min(...cand.map((t) => map.get(t.name).size));
  const t = pick(cand.filter((x) => map.get(x.name).size === min), rand);
  return { table: t.name, seat: pick(freeSeats(t, map.get(t.name)), rand) };
}

export const tableCounts = (tables, players) => { const map = seatMap(tables, players); return tables.filter((t) => t.open).map((t) => ({ name: t.name, seats: t.seats, n: map.get(t.name).size })); };

// What the floor should do next, most important first: final table, break a table, or balance.
export function floorAdvice(tables, players, opt = {}) {
  const open = tableCounts(tables, players), n = players.length, out = [];
  if (open.length < 2) return out;
  const finalSize = Math.max(2, Math.floor(Number(opt.finalSize) || 9));
  const threshold = Math.max(2, Math.floor(Number(opt.threshold) || 2));
  const finalT = open.find((t) => t.name === opt.finalTable) || open[0];
  // While registration is open more players can still come: only balance, never break or combine tables.
  if (!opt.regOpen && n <= Math.min(finalSize, finalT.seats)) { out.push({ kind: 'final', table: finalT.name, players: n }); return out; }
  const empty = open.filter((t) => !t.n);
  if (!opt.regOpen && empty.length) { out.push({ kind: 'close', table: empty[empty.length - 1].name }); return out; }
  const brk = open[open.length - 1];
  const room = open.filter((t) => t.name !== brk.name).reduce((s, t) => s + t.seats, 0);
  if (!opt.regOpen && n <= room) { out.push({ kind: 'break', table: brk.name, players: brk.n }); return out; }
  const map = seatMap(tables, players);
  const max = open.reduce((a, t) => (t.n > a.n ? t : a)), min = open.reduce((a, t) => (t.n < a.n ? t : a));
  if (max.n - min.n >= threshold) {
    const t = tables.find((x) => x.name === min.name);
    out.push({ kind: 'balance', from: max.name, to: min.name, seat: freeSeats(t, map.get(t.name))[0], diff: max.n - min.n });
  }
  return out;
}

// Break a table: each of its players to a random free seat at the open table with the fewest players.
export function breakPlan(tables, players, name, rand = Math.random) {
  const movers = players.filter((p) => p.table === name).map((p) => ({ ...p })).sort(() => rand() - 0.5);
  let rest = players.filter((p) => p.table !== name).map((p) => ({ ...p }));
  const moves = [];
  for (const m of movers) {
    const s = assignSeat(tables, rest, rand, [name]);
    if (!s) throw new Error('Not enough free seats to break ' + name);
    moves.push({ id: m.id, from: { table: m.table, seat: m.seat }, table: s.table, seat: s.seat });
    rest.push({ ...m, table: s.table, seat: s.seat });
  }
  return moves;
}

// Final table: everyone draws a new seat at one table.
export function finalPlan(tables, players, name, rand = Math.random) {
  const t = tables.find((x) => x.name === name);
  if (!t) throw new Error('No table ' + name);
  if (players.length > t.seats) throw new Error(`${players.length} players do not fit at ${name}`);
  const seats = Array.from({ length: t.seats }, (_, i) => i + 1).sort(() => rand() - 0.5);
  return players.map((p, i) => ({ id: p.id, from: { table: p.table, seat: p.seat }, table: name, seat: seats[i] }));
}

/* ---------------- Series points ---------------- */
// formula: round(mult × √entries ÷ √place, 1 decimal); table: fixed points by place. itmOnly: only paid places score.
export function pointsFor(rule, entries, place, paid) {
  if (!rule || !place || place < 1) return 0;
  if (rule.itmOnly && paid && place > paid) return 0;
  if (rule.type === 'table') return Number((rule.table || [])[place - 1]) || 0;
  const mult = Number(rule.mult) || 10;
  return Math.round(mult * Math.sqrt(Math.max(1, entries)) / Math.sqrt(place) * 10) / 10;
}

/* ---------------- Defaults and checks ---------------- */
const LV = (sb, bb, ante, minutes = 15) => ({ type: 'level', sb, bb, ante, minutes });
const BR = (minutes) => ({ type: 'break', sb: 0, bb: 0, ante: 0, minutes });
export const DEFAULT_LEVELS = [
  LV(100, 100, 100), LV(100, 200, 200), LV(200, 300, 300), LV(200, 400, 400), LV(300, 500, 500), LV(300, 600, 600), LV(400, 800, 800), LV(500, 1000, 1000), BR(15),
  LV(600, 1200, 1200), LV(800, 1600, 1600), LV(1000, 2000, 2000), LV(1200, 2400, 2400), LV(1500, 3000, 3000), LV(2000, 4000, 4000), LV(2500, 5000, 5000), LV(3000, 6000, 6000), BR(10),
  LV(4000, 8000, 8000), LV(5000, 10000, 10000), LV(6000, 12000, 12000), LV(8000, 16000, 16000), LV(10000, 20000, 20000), LV(15000, 30000, 30000), LV(20000, 40000, 40000), LV(25000, 50000, 50000), LV(30000, 60000, 60000), LV(40000, 80000, 80000), LV(50000, 100000, 100000),
];

export function defaultConfig() {
  return {
    subtitle: '',
    buyin: { contrib: 0, fee: 0, stack: 20000 },
    rebuy: { enabled: true, label: 'Rebuy', contrib: 0, fee: 0, stack: 20000, max: 0, whileActive: false, sameSeat: false },
    addon: { enabled: false, contrib: 0, fee: 0, stack: 0, max: 1 },
    lateRegIdx: 8, regClosed: false,
    prize: { mode: 'normal', guarantee: 0, manual: 0, unit: 100 },
    itm: { template: 'p10', places: 0, min: 1 },
    payoutOverride: null,
    levels: DEFAULT_LEVELS.map((l) => ({ ...l })),
    tables: ['T1', 'T2', 'T3', 'T4'].map((name) => ({ name, seats: 9, open: true })),
    balance: { threshold: 2, finalSize: 9, finalTable: '' },
    display: { footer: '' },
    announcement: '', h4h: false,
  };
}

const int = (v, min = 0, max = 1e12) => Math.min(max, Math.max(min, Math.floor(Number(v) || 0)));
const txt = (v, max = 120) => (typeof v === 'string' || typeof v === 'number' ? String(v).trim().slice(0, max) : '');
const money = (o = {}, d = {}) => ({ contrib: int(o.contrib ?? d.contrib), fee: int(o.fee ?? d.fee), stack: int(o.stack ?? d.stack) });

// Cleans a config from the page. Throws a readable Error when something cannot be saved.
export function cleanConfig(input) {
  const d = defaultConfig(), c = input && typeof input === 'object' ? input : {};
  const levels = (Array.isArray(c.levels) ? c.levels : d.levels).slice(0, 80).map((l) => {
    const type = l && l.type === 'break' ? 'break' : 'level';
    const minutes = Math.round(Math.min(600, Math.max(0.5, Number(l && l.minutes) || 0)) * 10) / 10;
    return type === 'break' ? { type, sb: 0, bb: 0, ante: 0, minutes } : { type, sb: int(l.sb), bb: int(l.bb), ante: int(l.ante), minutes };
  });
  if (!levels.length) throw new Error('The blind structure needs at least one level.');
  const names = new Set();
  const tables = (Array.isArray(c.tables) ? c.tables : d.tables).slice(0, 40).map((t) => {
    const name = txt(t && t.name, 12);
    if (!name) throw new Error('Every table needs a name.');
    if (names.has(name.toLowerCase())) throw new Error('Two tables are called ' + name + '.');
    names.add(name.toLowerCase());
    return { name, seats: int(t.seats || 9, 2, 10), open: t.open !== false };
  });
  if (!tables.length) throw new Error('Add at least one table.');
  const r = c.rebuy || {}, a = c.addon || {}, p = c.prize || {}, i = c.itm || {}, b = c.balance || {};
  const lateRegIdx = Number.isInteger(c.lateRegIdx) ? Math.min(Math.max(-1, c.lateRegIdx), levels.length - 1) : d.lateRegIdx;
  let override = null;
  if (Array.isArray(c.payoutOverride) && c.payoutOverride.length) override = c.payoutOverride.slice(0, 300).map((x) => ({ amount: int(x && x.amount), note: txt(x && x.note, 60) }));
  return {
    subtitle: txt(c.subtitle, 120),
    buyin: money(c.buyin, d.buyin),
    rebuy: { enabled: r.enabled !== false && !!(r.enabled ?? true), label: txt(r.label, 20) || 'Rebuy', ...money(r, d.rebuy), max: int(r.max, 0, 99), whileActive: !!r.whileActive, sameSeat: !!r.sameSeat },
    addon: { enabled: !!a.enabled, ...money(a, d.addon), max: int(a.max ?? 1, 1, 9) },
    lateRegIdx, regClosed: !!c.regClosed,
    prize: { mode: ['normal', 'guaranteed', 'manual'].includes(p.mode) ? p.mode : 'normal', guarantee: int(p.guarantee), manual: int(p.manual), unit: [1, 10, 50, 100, 500, 1000].includes(Number(p.unit)) ? Number(p.unit) : 100 },
    itm: { template: ITM_TEMPLATES.some((t) => t.id === i.template) ? i.template : 'p10', places: int(i.places, 0, 500), min: int(i.min ?? 1, 1, 50) },
    payoutOverride: override,
    levels, tables,
    balance: { threshold: int(b.threshold ?? 2, 2, 5), finalSize: int(b.finalSize ?? 9, 2, 10), finalTable: txt(b.finalTable, 12) },
    display: { footer: txt(c.display && c.display.footer, 140) },
    announcement: txt(c.announcement, 200), h4h: !!c.h4h,
  };
}

// The payout list shown everywhere: the director's own list when set, otherwise the ITM template.
export function payoutList(cfg, entries, pool) {
  if (Array.isArray(cfg.payoutOverride) && cfg.payoutOverride.length) return { places: cfg.payoutOverride.length, rows: cfg.payoutOverride.map((r) => ({ ...r })), manual: true };
  const places = paidPlaces(entries, cfg.itm);
  const amounts = payoutAmounts(pool, places, cfg.prize && cfg.prize.unit);
  const pct = payoutPercents(places);
  return { places, rows: amounts.map((amount, i) => ({ amount, pct: pct[i], note: '' })), manual: false };
}

// Blind structure from a spreadsheet: Level, SB, BB, Ante, Duration, Type (header optional).
export function parseLevels(text) {
  const rows = String(text || '').split(/\r?\n/).map((l) => l.split(/[,\t;]/).map((x) => x.trim())).filter((r) => r.some(Boolean));
  if (rows.length && !/\d/.test(rows[0].slice(1, 4).join(''))) rows.shift();
  const out = rows.map((r, i) => {
    const type = /break/i.test(r[5] || '') || /break/i.test(r[0] || '') ? 'break' : 'level';
    const minutes = Number(r[4]);
    if (!(minutes > 0)) throw new Error(`Row ${i + 1}: duration (minutes) is missing.`);
    if (type === 'break') return { type, sb: 0, bb: 0, ante: 0, minutes };
    const [sb, bb, ante] = [r[1], r[2], r[3]].map((v) => Number(String(v || '0').replace(/,/g, '')));
    if (!(bb > 0) || !(sb >= 0)) throw new Error(`Row ${i + 1}: SB / BB are not numbers.`);
    return { type, sb, bb, ante: ante || 0, minutes };
  });
  if (!out.length) throw new Error('No rows found.');
  return out;
}

/* ---------------- Formatting ---------------- */
export const fmt = (n) => Math.round(Number(n) || 0).toLocaleString('en-US');
export const peso = (n) => (Number(n) < 0 ? '−' : '') + '₱' + fmt(Math.abs(Number(n) || 0));
export const mmss = (ms) => {
  if (ms == null) return '—';
  const s = Math.max(0, Math.ceil(ms / 1000)), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(x).padStart(2, '0')}` : `${String(m).padStart(2, '0')}:${String(x).padStart(2, '0')}`;
};
export const ordinal = (n) => { const s = ['th', 'st', 'nd', 'rd'], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); };
