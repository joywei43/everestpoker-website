// Test mode for the Staffing page: answers the page's API calls inside this browser with sample data,
// so the planner can be tried without touching the live system. Nothing is sent anywhere.
import { DEFAULT_SETTINGS, addDays, setPersonShift } from './core.js';
// The codes used before the switch to O/A/E/N + DA–DE, so the switch (Shifts & rules) can be tried here.
const OLD_CODES = [['A', '13:00', '21:00'], ['B', '15:00', '23:00'], ['E', '17:00', '01:00'], ['DS', '18:00', '02:00'], ['M', '19:00', '03:00'], ['N', '20:00', '04:00']].map(([id, start, end]) => ({ id, name: id, start, end, open: true }));

const KEY = 'everest-staffing-demo-v6';
// Staff and the Dec 1–15 schedule Geraldine prepared (Charles left out for now; Geraldine works Dec 7–11).
const SEED_PEOPLE = [
  ['Geraldine', ['floor'], []], ['Cey', ['floor', 'reception', 'dealer'], []], ['Wilmer', ['dealer', 'floor'], []],
  ['Phoebe', ['reception', 'floor'], ['PB']], ['JD', ['reception'], []],
  ['Jhianna', ['cage', 'reception'], ['Jhiana']], ['Cay', ['cage'], []],
  ['Oliver', ['service'], []], ['Shout', ['service'], []], ['Regene', ['service'], []],
  ['Mhaiy', ['dealer'], []], ['Lhen', ['dealer'], []], ['Ysay', ['dealer'], []], ['Naj', ['dealer'], []],
];
const DAYS = Array.from({ length: 15 }, (_, i) => addDays('2026-12-01', i));
const SHEET = {
  Geraldine: '- - - - - - E A A A A - - E E',
  Cey: 'DS E E DS DS OFF DS A A A A E E E OFF',
  Cay: 'E OFF E E E E E A A A A OFF E E E',
  Jhianna: 'N E OFF N N N N M M M M E OFF N N',
  Phoebe: 'E OFF OFF E E E E DS DS DS DS DS DS DS DS',
  JD: 'E E E E OFF OFF E A A A A OFF OFF E E',
  Regene: 'OFF OFF N N M E E A A A A E E OFF OFF',
  Oliver: 'N N OFF OFF N N N M M M M N N N N',
  Shout: 'E E E E E OFF OFF E E E E OFF OFF E E',
  Wilmer: 'OFF E E E E - E M M M M E E OFF -', // AF (acting floor when Cey is off) left out for now
  Mhaiy: 'OFF OFF DS DS DS E DS B B B B DS DS E E',
  Lhen: 'E DS N N OFF DS N DS DS DS DS N OFF DS DS',
  Ysay: 'DS - - - N N - A A A A - - N -',
  Naj: 'N M - - - - - A A A A - N - N',
};
const TOURNAMENT = ['2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-22', '2026-12-23', '2026-12-24', '2026-12-25', '2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31'];

function seed() {
  const docs = {}, put = (kind, id, data) => { docs[kind + '/' + id] = { kind, id, data, v: 1, at: Date.now() / 1000 | 0, by: 'demo' }; };
  put('settings', 'main', { ...DEFAULT_SETTINGS });
  for (const { id, ...t } of OLD_CODES) put('template', id, t);
  const people = SEED_PEOPLE.map(([name, roles, aliases]) => ({ name, roles, aliases, employer: 'Everest', fixedOff: [], status: 'active', note: '' }));
  for (const p of people) put('person', p.name.replace(/\W+/g, '-'), p);
  const codes = new Set(OLD_CODES.map((t) => t.id));
  const plans = {};
  for (const d of [...new Set([...DAYS, ...TOURNAMENT])]) plans[d] = { type: TOURNAMENT.includes(d) ? 'tournament' : 'regular', shifts: [] };
  for (const p of people) SHEET[p.name].split(' ').forEach((c, i) => { if (codes.has(c)) plans[DAYS[i]] = setPersonShift(plans[DAYS[i]], p, c, OLD_CODES); });
  for (const [d, plan] of Object.entries(plans)) put('day', d, plan);
  return { docs };
}
let S; try { S = JSON.parse(localStorage.getItem(KEY)) || seed(); } catch (e) { S = seed(); }
const persist = () => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) {} };
export function resetDemo() { S = seed(); persist(); }

let who = { user: 'Manager (test)', role: 'master' };
try { const w = JSON.parse(sessionStorage.getItem(KEY + '-who')); if (w) who = w; } catch (e) {}
const list = (kind) => Object.values(S.docs).filter((d) => d.kind === kind && d.data).map((d) => ({ id: d.id, ...d.data, _v: d.v, _at: d.at, _by: d.by })).sort((a, b) => a.id.localeCompare(b.id));
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const wd = (d) => new Date(d + 'T00:00:00Z').getUTCDay();

function stats(from, to) {
  // Sample history: one table from 18:00, a second 20:00–00:00, a third on Fri/Sat 21:00–01:00.
  const row = (w) => Array.from({ length: 24 }, (_, i) => { const h = (i + 10) % 24; let n = (h >= 18 || h < 2) ? 1 : 0; if (h >= 20 && h < 24) n += 0.8; if ((w === 5 || w === 6) && (h >= 21 || h < 1)) n += 0.9; return Math.round(n * 10) / 10; });
  const tableHours = {}; for (let d = from; d <= to; d = addDays(d, 1)) tableHours[d] = [5, 6].includes(wd(d)) ? 15 : 11;
  return { from, to, weeks: 6, startHour: 10, tableHours, byWeekday: [0, 1, 2, 3, 4, 5, 6].map(row), samples: [6, 6, 6, 6, 6, 6, 6] };
}

async function handle(path, method, body, q) {
  if (path === '/login' && method === 'POST') {
    const staff = /^staff$/i.test(String(body.username || '').trim());
    who = staff ? { user: 'Staff (test)', role: 'staff' } : { user: 'Manager (test)', role: 'master' };
    try { sessionStorage.setItem(KEY + '-who', JSON.stringify(who)); } catch (e) {}
    return json({ token: 'f'.repeat(64), expires: 0, ...who });
  }
  if (path === '/logout') return json({ ok: true });
  if (path === '/me') return json(who);
  if (path === '/staffing' && method === 'GET') {
    const from = q.get('from'), to = q.get('to');
    return json({ me: who.user, role: who.role, settings: list('settings')[0] || null, people: list('person'), templates: list('template'),
      days: list('day').filter((d) => d.id >= from && d.id <= to), attend: list('attend').filter((d) => d.id >= from && d.id <= to), leaves: list('leave'),
      tipRoster: [['Dealer', ['Wilmer', 'Lhen', 'Mhaiy', 'Ysay', 'Naj']], ['Floor Manager', ['Cey']], ['Administration Manager', ['Phoebe']], ['Cage', ['Jhianna', 'Cay']], ['Service (FnB)', ['Shout', 'Oliver', 'Regene']]].map(([role, names]) => ({ role, names })) });
  }
  if (path === '/staffing/stats') return json(stats(q.get('from'), q.get('to')));
  if (path === '/staffing/runs') { // sample tables: one from 18:30, a second on busy nights
    const d = q.get('day'), start = Date.parse(d + 'T10:00:00+08:00') / 1000, at = (h, m = 0) => start + ((h - 10 + 24) % 24) * 3600 + m * 60;
    const w = wd(d), runs = [{ table_name: 'Table 1', opened_at: at(18, 30), closed_at: at(w === 5 || w === 6 ? 4 : 2) }];
    if (w === 5 || w === 6 || TOURNAMENT.includes(d)) runs.push({ table_name: 'Table 2', opened_at: at(20, 45), closed_at: at(0, 30) });
    if (TOURNAMENT.includes(d)) runs.push({ table_name: 'Tournament', opened_at: at(13), closed_at: at(22) });
    const now = Date.now() / 1000 | 0;
    return json({ day: d, start, end: start + 86400, now, runs: runs.filter((r) => r.opened_at < now).map((r) => ({ ...r, closed_at: r.closed_at > now ? null : r.closed_at })) });
  }
  if (path === '/staffing/doc' && method === 'POST') {
    const { kind, id, op, data, ifVersion } = body, key = kind + '/' + id, cur = S.docs[key];
    const manager = who.role !== 'staff';
    if (['settings', 'person', 'template', 'day'].includes(kind) && !manager) return json({ error: 'Only a manager can change the staff list, shifts and the plan.' }, 403);
    if (ifVersion != null && (cur && cur.data ? cur.v : cur ? cur.v : 0) !== ifVersion) return json({ error: 'Someone else changed this. Reload and try again.' }, 409);
    let d = op === 'set' ? { ...data } : null;
    if (d) for (const k of Object.keys(d)) if (k.startsWith('_')) delete d[k];
    if (kind === 'leave') {
      const old = cur && cur.data;
      if (op === 'delete' && !manager && !(old && old.status === 'pending')) return json({ error: 'Only a manager can remove this.' }, 403);
      if (d && !old) { if (!manager) d.status = 'pending'; d.requestedBy = who.user; if (d.status !== 'pending') d.decidedBy = who.user; }
      else if (d) { if (!manager) return json({ error: 'Only a manager can approve or change leave.' }, 403); d.requestedBy = old.requestedBy; if (d.status !== old.status) d.decidedBy = who.user; }
    }
    if (kind === 'attend' && d) d.by = who.user;
    S.docs[key] = { kind, id, data: d, v: (cur ? cur.v : 0) + 1, at: Date.now() / 1000 | 0, by: who.user };
    persist();
    return json({ ok: true, version: S.docs[key].v, tips: kind === 'day' || kind === 'attend' ? { synced: true, demo: true } : null });
  }
  return json({ error: 'Not found' }, 404);
}

// Inside a preview frame the browser's confirm() box is blocked, so test mode says yes to every "Are you sure?".
if (window.self !== window.top) window.confirm = () => true;
const realFetch = window.fetch.bind(window);
const API = (window.EVEREST_API_URL || 'https://everest-waiting-api.drumsjw47.workers.dev').replace(/\/$/, '');
window.fetch = async (input, init = {}) => {
  const url = typeof input === 'string' ? input : input.url;
  if (!url.startsWith(API)) return realFetch(input, init);
  const u = new URL(url), body = init.body ? JSON.parse(init.body) : {};
  return handle(u.pathname.replace(new URL(API).pathname.replace(/\/$/, ''), '').replace(/\/$/, ''), (init.method || 'GET').toUpperCase(), body, u.searchParams);
};
