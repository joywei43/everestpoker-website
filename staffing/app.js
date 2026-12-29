// Staffing page app. Loaded by index.html (live API) and demo.html (test data in this browser only).
import * as C from './core.js';
import { readXlsx, writeXlsx } from './xlsx.js';
const API = (window.EVEREST_API_URL || 'https://everest-waiting-api.drumsjw47.workers.dev').replace(/\/$/, '');
const TOKEN_KEY = 'ppm-session';
const root = document.getElementById('root');
let token = sessionStorage.getItem(TOKEN_KEY) || '';
let me = '', role = 'staff';
const isManager = () => role === 'admin' || role === 'master';
// Adding or deleting a shift code, and switching codes, is for the owner (Master login) only.
const isOwner = () => role === 'master';
const readOnly = () => role === 'senior';

// ---------- helpers ----------
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const manilaNow = () => { const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(new Date()).map((x) => [x.type, x.value])); return { day: `${p.year}-${p.month}-${p.day}`, hour: +p.hour % 24, time: `${String(+p.hour % 24).padStart(2, '0')}:${p.minute}` }; };
const bizToday = () => { const n = manilaNow(); return n.hour < 10 ? C.addDays(n.day, -1) : n.day; };
const fmtDay = (d) => `${C.WD[C.weekday(d)]} ${+d.slice(8)} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][+d.slice(5, 7) - 1]}`;
const fmtDayY = (d) => `${fmtDay(d)} ${d.slice(0, 4)}`; // with the year: headings, uploads and PDFs
const range = (from, to) => { const out = []; for (let d = from; d <= to; d = C.addDays(d, 1)) out.push(d); return out; };
const slug = (s) => String(s || '').trim().replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'x' + Date.now().toString(36);
const typeChip = (t) => ({ regular: '<span class="chip">Regular</span>', busy: '<span class="chip amber">Busy</span>', tournament: '<span class="chip blue">Tournament</span>', closed: '<span class="chip dark">Closed</span>' }[t] || '');
const clone = (x) => JSON.parse(JSON.stringify(x));
function toast(text, kind = 'ok') { const d = document.createElement('div'); d.className = `msg ${kind} toast`; d.textContent = text; document.body.appendChild(d); setTimeout(() => d.remove(), kind === 'err' ? 6000 : 2600); }

async function api(path, method = 'GET', body) {
  const res = await fetch(API + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  let data = {}; try { data = await res.json(); } catch (e) {}
  if (res.status === 401) { token = ''; sessionStorage.removeItem(TOKEN_KEY); render(); throw new Error('Please sign in again.'); }
  if (!res.ok) throw new Error(data.error || 'Request failed (' + res.status + ')');
  return data;
}
const save = (kind, id, data, ifVersion) => api('/staffing/doc', 'POST', { kind, id, op: data ? 'set' : 'delete', ...(data ? { data } : {}), ...(ifVersion != null ? { ifVersion } : {}) });

// ---------- data ----------
let D = null; // { settings, people, templates, days:{day:plan}, attend:{day:doc}, leaves, tipRoster, from, to }
async function load(from, to) {
  const r = await api('/staffing?' + new URLSearchParams({ from, to }));
  me = r.me || me; role = r.role || role;
  D = { from, to, settings: C.settingsOf(r.settings), rawSettings: r.settings, people: r.people.sort((a, b) => a.name.localeCompare(b.name)), templates: r.templates,
    days: Object.fromEntries(r.days.map((x) => [x.id, x])), attend: Object.fromEntries(r.attend.map((x) => [x.id, x])), leaves: r.leaves, tipRoster: r.tipRoster || [] };
  return D;
}
const ctx = () => ({ templates: D.templates, settings: D.settings, people: D.people, leaves: D.leaves });
// The same, with a day's attendance, so changed (actual) hours count instead of the plan.
const actx = (marks) => ({ ...ctx(), marks });
const roleName = (id) => (D.settings.roles.find((r) => r.id === id) || { name: id }).name;
const tplName = (id) => (D.templates.find((t) => t.id === id) || { name: id }).name;
const planOf = (d) => D.days[d] ? D.days[d] : C.newPlan('regular', D.templates);
// Staff on the list for a day (a person past their last day drops off from then on).
const activePeople = (day) => D.people.filter((p) => day ? C.staffOn(p, day) : p.status !== 'inactive');

// ---------- shell ----------
const TABS = [['today', 'Today'], ['planner', 'Planner'], ['staff', 'Staff'], ['shifts', 'Shifts & rules'], ['leave', 'Leave'], ['reports', 'Reports']];
const hashParts = () => { const [p, q] = location.hash.replace(/^#\/?/, '').split('?'); return { page: TABS.some(([k]) => k === p) ? p : 'today', q: new URLSearchParams(q || '') }; };
let dirty = {}; // planner edits not saved yet: day → plan
window.addEventListener('beforeunload', (e) => { if (Object.keys(dirty).length) { e.preventDefault(); e.returnValue = ''; } });
window.addEventListener('hashchange', () => { if (Object.keys(dirty).length && !location.hash.startsWith('#/planner') && !confirm('You have plan changes that are not saved. Leave without saving?')) { history.back(); return; } if (!location.hash.startsWith('#/planner')) dirty = {}; render(); });

function render() {
  if (!token) return renderLogin();
  const { page } = hashParts();
  root.innerHTML = `<header class="top"><b class="brand">EVEREST</b><span>Staffing</span>
    <span class="who"><a href="../admin/">Admin console</a><span>${esc(me)} · ${isManager() ? 'Manager' : readOnly() ? 'Read only' : 'Staff'}</span><button class="btn sm" id="out">Sign out</button></span></header>
    <nav class="tabs" aria-label="Staffing">${TABS.map(([k, n]) => `<a href="#/${k}" ${k === page ? 'aria-current="page"' : ''}>${n}</a>`).join('')}</nav>
    <main id="view"><p class="muted">Loading…</p></main>`;
  document.getElementById('out').onclick = async () => { try { await api('/logout', 'POST', {}); } catch (e) {} token = ''; sessionStorage.removeItem(TOKEN_KEY); render(); };
  const view = document.getElementById('view');
  ({ today: vToday, planner: vPlanner, staff: vStaff, shifts: vShifts, leave: vLeave, reports: vReports })[page](view).catch((e) => { view.innerHTML = `<div class="msg err">${esc(e.message)}</div>`; });
}
function renderLogin() {
  root.innerHTML = `<div class="card login"><div style="background:#121212;border-radius:12px;padding:16px;text-align:center;margin-bottom:16px"><b style="color:#d9b25e;letter-spacing:.14em">EVEREST POKER ROOM</b></div><h1>Staffing</h1><p class="sub">Sign in with your Admin account</p>
    <form id="lf" style="margin-top:14px;display:flex;flex-direction:column;gap:12px"><label class="f">Username<input type="text" id="un" autocomplete="username" required maxlength="60" autocapitalize="off"></label>
    <label class="f">Password<input type="password" id="pw" autocomplete="current-password" required maxlength="200"></label><button class="btn primary">Sign in</button><div id="lm"></div></form></div>`;
  document.getElementById('lf').onsubmit = async (e) => {
    e.preventDefault();
    try {
      const res = await fetch(API + '/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: document.getElementById('un').value.trim(), password: document.getElementById('pw').value }) });
      const d = await res.json(); if (!res.ok) throw new Error(d.error || 'Sign in failed');
      if (d.role === 'dealer') throw new Error('Dealer accounts can only use the insurance app.');
      token = d.token; me = d.user; role = d.role; sessionStorage.setItem(TOKEN_KEY, token); render();
    } catch (err) { document.getElementById('lm').innerHTML = `<div class="msg err">${esc(err.message)}</div>`; }
  };
}
const setupBanner = () => (!D.templates.length || !D.people.length) && isManager() ? `<div class="card note"><h2>Set up the staffing system</h2><p class="sub">${!D.people.length ? 'Add the staff (Staff tab → <b>Import from tip roster</b> brings in everyone from the cage tip list). ' : ''}${!D.templates.length ? 'Create the shifts (Shifts &amp; rules tab → <b>Add the standard shifts</b>: Operation team O, A, E, N and dealer codes D14–D21).' : ''}</p></div>` : '';

// ---------- Hour-by-hour chart ----------
const ROLE_COLOR = { floor: '#1F5FA8', reception: '#7A4FB5', cage: '#B7791F', service: '#1E6B43', dealer: '#2A3442' };
const roleColor = (r) => ROLE_COLOR[r] || ['#A23B72', '#2E86AB', '#6C757D'][[...r].reduce((a, c) => a + c.charCodeAt(0), 0) % 3];
// Bars of who works when, with a count per role for every hour underneath (red = below the hourly minimum while dealers are on).
const hm = (min) => { const h = Math.floor(min / 60), m = Math.round(min % 60); return h && m ? `${h}h ${m}m` : h ? `${h}h` : `${m}m`; };
function ganttHtml(day, plan, att = {}, runs = null) {
  const bars = C.timeline(plan, actx(att));
  if (!bars.length && !(runs && runs.length)) return '<p class="muted">Nobody is planned on this day.</p>';
  const ots = Object.entries(att).filter(([, m]) => m && m.ot).map(([n, m]) => ({ name: n, ...m.ot, x: C.overtimeOf(plan, actx(att), n, m.ot.until) })).filter((o) => o.x && o.x.minutes > 0);
  const ends = [...bars, ...(runs || []), ...ots.map((o) => o.x)];
  const h0 = Math.max(0, Math.floor(Math.min(...ends.map((b) => b.from)) / 60) - 1), h1 = Math.min(24, Math.ceil(Math.max(...ends.map((b) => b.to)) / 60) + 1), span = (h1 - h0) * 60;
  const absent = Object.entries(att).filter(([, m]) => m && m.status === 'absent').map(([n]) => n);
  const U = runs ? C.usage(plan, actx(att), runs, absent) : null;
  const tl = (m) => C.hourLabel(Math.round(m));
  const pct = (m) => ((m - h0 * 60) / span) * 100, hours = Array.from({ length: h1 - h0 }, (_, i) => h0 + i);
  const cov = C.coverage(plan, actx(att)), gaps = C.hourGaps(plan, actx(att)), min = D.settings.hourlyMin || {};
  const n = manilaNow(), rel = day === bizToday() ? ((n.hour * 60 + +n.time.slice(3) - 600 + 1440) % 1440) : null;
  const nowLine = rel != null && rel >= h0 * 60 && rel <= h1 * 60 ? `<i class="gnow" style="left:${pct(rel)}%"></i>` : '';
  const grid = `<div class="gtrack-bg">${hours.map((h) => `<span style="left:${pct(h * 60)}%"></span>`).join('')}</div>`;
  // Tables from PPM on top: the bar is open time, the light end is the 30-minute close-down.
  const tables = U ? [...new Set(runs.map((r) => r.table))].sort() : [];
  const tableRows = tables.map((t) => `<div class="grow"><div class="gname"><span class="gdot" style="background:${runs.some((r) => r.table === t && r.extra) ? 'var(--blue)' : 'var(--gold)'}"></span><b>${esc(t)}</b><small>${runs.some((r) => r.table === t && r.extra) ? 'tournament' : 'table'}</small></div>
      <div class="gtrack">${grid}${nowLine}${runs.filter((r) => r.table === t).map((r) => `<div class="gprep" style="left:${pct(Math.max(h0 * 60, r.from))}%;width:${pct(Math.min(h1 * 60, r.to + C.PREP)) - pct(Math.max(h0 * 60, r.from))}%"></div><div class="gbar gtable ${r.extra ? 'gtour' : ''}" style="left:${pct(r.from)}%;width:${pct(r.to) - pct(r.from)}%" title="${esc(t)} ${tl(r.from)}–${r.live ? 'now' : tl(r.to)}"><span>${tl(r.from)}–${r.live ? 'open' : tl(r.to)} · ${hm(r.to - r.from)}</span></div>`).join('')}</div></div>`).join('');
  const openRow = U ? `<div class="grow cov"><div class="gname"><b>Tables open</b></div><div class="gcells">${hours.map((h) => { const sl = U.open.slice(h * 60, h * 60 + 60), mx = Math.max(...sl); return `<span class="${mx ? 'tb' : ''}" title="${esc(C.hourLabel(h * 60))}">${mx || ''}</span>`; }).join('')}</div></div>` : '';
  const extraRow = U ? `<div class="grow cov"><div class="gname"><span class="gdot" style="background:${roleColor('dealer')}"></span>Extra dealers</div><div class="gcells">${hours.map((h) => { const mn = U.extraDealer.slice(h * 60, h * 60 + 60).reduce((a, v) => a + v, 0), mx = Math.max(...U.extraDealer.slice(h * 60, h * 60 + 60)); return `<span class="${mx ? 'gap' : ''}" title="${esc(C.hourLabel(h * 60))} · ${hm(mn)} of extra dealer time">${mx ? '+' + mx : ''}</span>`; }).join('')}</div></div>` : '';
  const rows = bars.map((b) => { const st = (att[b.name] || {}).status, pu = U && U.person.find((x) => x.name === b.name);
    const lead = pu ? pu.idle.filter(([a, z]) => a <= b.from && z > b.from).reduce((v, [, z]) => Math.max(v, ((Math.min(z, b.to) - b.from) / (b.to - b.from)) * 100), 0) : 0; // keep the label clear of hatching at the start
    const idle = pu ? pu.idle.filter(([a, z]) => a < b.to && z > b.from).map(([a, z]) => `<div class="gidle" style="left:${pct(Math.max(a, b.from))}%;width:${pct(Math.min(z, b.to)) - pct(Math.max(a, b.from))}%" title="Idle ${tl(Math.max(a, b.from))}–${tl(Math.min(z, b.to))}: no table open or being set up"></div>`).join('') : '';
    return `<div class="grow"><div class="gname"><span class="gdot" style="background:${roleColor(b.role)}"></span><b>${esc(b.name)}</b><small>${esc(roleName(b.role))}${D.people.some((p) => p.flexible && C.lc(p.name) === C.lc(b.name)) ? ' · flexible' : ''}</small></div>
      <div class="gtrack">${grid}${nowLine}<div class="gbar ${st === 'absent' ? 'absent' : ''}" style="left:${pct(b.from)}%;width:${pct(b.to) - pct(b.from)}%;background:${roleColor(b.role)}" title="${esc(b.name)} · ${esc(b.label)} ${b.start}–${b.end}${b.actual ? ` (planned ${b.plannedStart}–${b.plannedEnd})` : ''}"><span style="${lead ? `margin-left:${Math.min(lead, 70)}%` : ''}">${esc(b.label)} ${b.start}–${b.end}${b.actual ? ' · actual' : ''}${b.tbc ? ' (TBC)' : ''}${st === 'absent' ? ' · ABSENT' : st === 'late' ? ` · LATE ${((C.lateOf(plan, actx(att), b.name, (att[b.name] || {}).in) || {}).minutes) || 0} min` : ''}</span></div>${idle}${ots.filter((o) => C.lc(o.name) === C.lc(b.name) && o.x.from === (b.full ?? b.to)).map((o) => `<div class="gbar got ${o.approvedBy ? 'ok' : ''}" style="left:${pct(o.x.from)}%;width:${pct(o.x.to) - pct(o.x.from)}%" title="Overtime to ${esc(o.until)} · ${o.approvedBy ? 'approved by ' + esc(o.approvedBy) : 'not approved'} · ${esc(o.reason || '')}"><span>OT ${hm(o.x.minutes)}</span></div>`).join('')}</div>${pu && pu.idleMin ? `<div class="gidletxt">idle ${hm(pu.idleMin)}</div>` : ''}</div>`; }).join('');
  const covRows = D.settings.roles.filter((r) => cov[r.id] && cov[r.id].some((x) => x.length) || min[r.id] > 0).map((r) => `<div class="grow cov"><div class="gname"><span class="gdot" style="background:${roleColor(r.id)}"></span>${esc(r.name)}</div>
      <div class="gcells">${hours.map((h) => { const c = cov[r.id][h].length, gap = gaps.some((g) => g.role === r.id && h >= g.from && h < g.to); return `<span class="${gap ? 'gap' : c ? 'on' : ''}" title="${esc(C.hourLabel(h * 60))} · ${esc(cov[r.id][h].join(', ') || 'nobody')}">${c || (gap ? '0' : '')}</span>`; }).join('')}</div></div>`).join('');
  return `<div class="gantt"><div class="grow ghead"><div class="gname"></div><div class="gcells">${hours.map((h) => `<span>${String((h + 10) % 24).padStart(2, '0')}</span>`).join('')}</div></div>
    ${U ? (tables.length ? tableRows : '<div class="grow"><div class="gname"><b>Tables</b></div><div class="small muted">No table opened in PPM on this day.</div></div>') + '<div class="gsep"></div>' : ''}
    ${rows}<div class="grow ghead"><div class="gname small muted">Per hour</div><div></div></div>${openRow}${covRows}${extraRow}</div>
    ${U ? usageSummary(U) : ''}
    ${gaps.length ? `<div class="issues">${gaps.map((g) => `<div class="e">• No ${esc(roleName(g.role))} ${esc(g.label)} while dealers are on</div>`).join('')}</div>` : '<p class="small" style="color:var(--green)">Every role is covered in every hour the tables run.</p>'}`;
}

function usageSummary(U) {
  const useful = U.staffMin - U.idleMin - U.extraDealerMin, pctUse = U.staffMin ? Math.round((useful / U.staffMin) * 100) : 0;
  const idlers = U.person.filter((p) => p.idleMin).sort((a, b) => b.idleMin - a.idleMin);
  return `<div class="grid" style="margin-top:12px">
    <div class="tile"><div class="k">Table hours (PPM)</div><div class="v">${hm(U.tableMin)}</div></div>
    <div class="tile"><div class="k">Staff hours on duty</div><div class="v">${hm(U.staffMin)}</div></div>
    <div class="tile"><div class="k">Idle staff time (no table)</div><div class="v" style="color:${U.idleMin ? 'var(--red)' : 'var(--green)'}">${hm(U.idleMin)}</div></div>
    <div class="tile"><div class="k">Extra dealer time</div><div class="v" style="color:${U.extraDealerMin ? 'var(--red)' : 'var(--green)'}">${hm(U.extraDealerMin)}</div><div class="small muted">dealers beyond tables + ${D.settings.dealerExtra}</div></div>
    <div class="tile"><div class="k">Staff time used</div><div class="v">${pctUse}%</div></div></div>
    <div class="issues" style="margin-top:8px">${U.openSegs.length ? '' : '<div class="w">• No table ran — everyone on duty counts as idle.</div>'}
      ${idlers.length ? `<div class="w">• Idle: ${idlers.map((p) => `${esc(p.name)} ${hm(p.idleMin)} (${p.idle.map(([a, b]) => C.hourLabel(a) + '–' + C.hourLabel(b)).join(', ')})`).join(' · ')}</div>` : ''}
      ${U.extraSegs.length ? `<div class="w">• Extra dealers: ${U.extraSegs.map((x) => `${C.hourLabel(x.from)}–${C.hourLabel(x.to)} +${x.n}`).join(' · ')}</div>` : ''}</div>
    <p class="small muted">Close-down (30 min after a table closes, also during a pause) counts as working time, not idle. Time before a table opens is not covered. Absent people are left out.</p>`;
}

// ---------- Today ----------
async function vToday(view) {
  const day = hashParts().q.get('d') || bizToday();
  await load(C.addDays(day, -1), C.addDays(day, 1));
  let runs = null, tourneyRaw = null; try { const r = await api('/staffing/runs?' + new URLSearchParams({ day })); runs = C.runsToMinutes(r.runs, r.start, r.now); tourneyRaw = { runs: r.tourney || [], start: r.start, now: r.now }; } catch (e) {}
  // Tournament tables: typed in by a supervisor if any, otherwise read from the tournament system.
  const extra = C.extraRuns(D.days[day]);
  if (extra.length) runs = [...(runs || []), ...extra];
  else if (tourneyRaw && tourneyRaw.runs.length) runs = [...(runs || []), ...C.runsToMinutes(tourneyRaw.runs, tourneyRaw.start, tourneyRaw.now).map((x) => ({ ...x, extra: true }))];
  const saved = !!D.days[day], plan = planOf(day), att = (D.attend[day] && D.attend[day].marks) || {}, issues = C.checkDay(day, plan, actx(att));
  const wm = C.workMap(plan, D.templates, D.settings);
  const onLeave = D.leaves.filter((l) => l.status === 'approved' && l.from <= day && l.to >= day);
  const offToday = activePeople(day).filter((p) => !wm.has(C.lc(p.name)));
  const shortages = issues.filter((x) => x.level === 'error' && /short/.test(x.text)), hourGapN = C.hourGaps(plan, actx(att)).length;
  const absent = Object.entries(att).filter(([, m]) => m.status === 'absent').map(([n]) => n);
  const free = (roleId, info) => activePeople(day).filter((p) => C.canDo(p, roleId) && !C.availability(p, day, D.leaves).block && !(wm.get(C.lc(p.name)) || []).some((x) => x.from < info.to && info.from < x.to));
  const canMark = !readOnly();
  view.innerHTML = `${setupBanner()}
    <div class="row between"><div><h1>Today · ${fmtDayY(day)} ${typeChip(plan.type)}</h1><p class="sub">Business day ${day} (10:00 → 10:00). ${saved ? '' : '<b>No plan saved for this day</b> — showing the standard shifts with nobody assigned.'}</p></div>
    <div class="row noprint"><button class="btn sm" id="prev">‹ Prev</button><input type="date" id="dd" value="${day}"><button class="btn sm" id="next">Next ›</button><button class="btn sm" id="daypdf">Day PDF</button>${isManager() ? `<a class="btn sm" href="#/planner?w=${C.mondayOf(day)}">Edit in planner</a>` : ''}</div></div>
    <div class="grid">
      <div class="tile"><div class="k">Working today</div><div class="v">${wm.size}</div></div>
      ${(() => { const gaps = shortages.reduce((a, x) => a + (+(x.text.match(/short (\d+)/) || [0, 0])[1]), 0) + absent.filter((n) => wm.has(C.lc(n))).length + hourGapN; return `<div class="tile"><div class="k">Gaps (missing, absent, uncovered hours)</div><div class="v" style="color:${gaps ? 'var(--red)' : 'var(--green)'}">${gaps}</div></div>`; })()}
      <div class="tile"><div class="k">Absent</div><div class="v">${absent.length}</div></div>
      <div class="tile"><div class="k">On leave</div><div class="v">${onLeave.length}</div></div>
      ${(() => { const list = Object.entries(att).filter(([, m]) => m && m.ot), tot = list.reduce((a, [n, m]) => a + ((C.overtimeOf(plan, actx(att), n, m.ot.until) || { minutes: 0 }).minutes), 0), notOk = list.filter(([, m]) => !m.ot.approvedBy).length; return `<div class="tile"><div class="k">Overtime</div><div class="v" style="color:${notOk ? 'var(--red)' : 'inherit'}">${hm(tot)}</div><div class="small ${notOk ? '' : 'muted'}" style="${notOk ? 'color:var(--red)' : ''}">${list.length ? `${list.length} person(s)${notOk ? ` · ${notOk} not approved` : ' · all approved'}` : 'none recorded'}</div></div>`; })()}
    </div>
    ${plan.type === 'closed' ? '' : (tourneyAuto = runs ? runs.filter((r) => r.extra && !C.extraRuns(D.days[day]).length) : [], extraTablesCard(day))}
    ${plan.type === 'closed' ? '' : `<section class="card"><div class="row between"><h2>Tables and staff, hour by hour</h2><span class="small muted">Business day from 10:00. Gold = PPM tables; blue = tournament tables; hatched = idle; red line = now.</span></div><div style="margin-top:10px">${ganttHtml(day, plan, att, runs)}</div></section>`}
    ${plan.type === 'closed' ? '<div class="card"><h2>Closed</h2><p class="sub">No shifts today.</p></div>' : plan.shifts.map((s, i) => {
      const info = C.shiftInfo(s, D.templates, D.settings, plan.type);
      return `<section class="card today-shift"><div class="row between"><h2>${esc(info.name)} · ${info.start}–${info.end}</h2><span class="muted">${info.open ? '' : `${info.tables} table${info.tables === 1 ? '' : 's'} · `}${info.hours} h${info.tbc ? ' · times TBC' : ''}</span></div>
        ${Object.entries(info.need).filter(([r, n]) => n > 0 || ((s.assign || {})[r] || []).length).map(([r, n]) => {
          const names = ((s.assign || {})[r] || []).filter(Boolean), slots = [];
          for (let k = 0; k < Math.max(n, names.length); k++) slots.push(names[k] || null);
          return slots.map((nm) => {
            if (!nm) { const f = free(r, info).map((p) => p.name); return `<div class="slot missing"><span><span class="chip">${esc(roleName(r))}</span> <span class="nm">Missing</span></span><span class="small muted">${f.length ? 'Free and able: ' + f.map(esc).join(', ') : 'Nobody free with this skill'}</span></div>`; }
            const m = att[nm] || {}, st = m.status || '', ot = m.ot ? C.overtimeOf(plan, actx(att), nm, m.ot.until) : null;
            const over = st === 'absent' ? 0 : C.overtimeMissing(plan, actx(att), nm);
            const otChip = m.ot ? `<span class="chip ${m.ot.approvedBy ? 'green' : 'red'}" title="${esc(m.ot.reason || '')}">OT ${hm(ot ? ot.minutes : 0)} · until ${esc(m.ot.until)} · ${m.ot.approvedBy ? 'approved by ' + esc(m.ot.approvedBy) : 'NOT approved'}</span>` : '';
            return `<div class="slot"><span><span class="chip">${esc(roleName(r))}</span> <span class="nm">${esc(nm)}</span>${st === 'late' && m.in ? ` <span class="small muted">arrived ${esc(m.in)}</span>` : ''}${st === 'late' ? ` <span class="chip red">LATE ${(C.lateOf(plan, ctx(), nm, m.in) || { minutes: m.lateMin || 0 }).minutes} min</span>` : ''}${m.status === 'absent' && free(r, info).length ? ` <span class="small muted">· free to call in: ${free(r, info).map((p) => esc(p.name)).join(', ')}</span>` : ''} ${otChip}${over ? ` <span class="chip red">${hm(over)} over the planned hours · overtime not recorded</span>` : ''}</span>
              <span class="slotctl">${st === 'absent' ? '' : hoursCtl(nm, info, C.actualOf(att, nm, info.code), canMark)}${canMark ? `<span class="seg" role="group" aria-label="Attendance for ${esc(nm)}"><button class="p" data-mark="present" data-n="${esc(nm)}" aria-pressed="${st === 'present'}">Present</button><button class="l" data-mark="late" data-n="${esc(nm)}" aria-pressed="${st === 'late'}">Late</button><button class="a" data-mark="absent" data-n="${esc(nm)}" aria-pressed="${st === 'absent'}">Absent</button></span> <button class="btn sm" data-ot="${esc(nm)}">${m.ot ? 'Edit overtime' : 'Overtime'}</button>` : `<span class="chip">${esc(st || '—')}</span>`}</span></div>`;
          }).join('');
        }).join('')}</section>`;
    }).join('')}
    ${issues.length ? `<section class="card"><h2>Check</h2><div class="issues">${issues.map((x) => `<div class="${x.level === 'error' ? 'e' : 'w'}">• ${esc(x.text)}</div>`).join('')}</div></section>` : ''}
    <section class="card"><h2>Not working today</h2><p class="sub">${offToday.length ? offToday.map((p) => { const a = C.availability(p, day, D.leaves); return `<span class="chip ${a.block ? 'red' : ''}">${esc(p.name)}${a.block ? ' · ' + esc(a.block) : ''}</span>`; }).join(' ') : 'Everyone is working.'}</p>
    <p class="small muted">Attendance and actual hours are saved straight away. Actual hours do not change the plan; the chart, idle time and overtime follow them. ${D.settings.tipSync ? 'Someone marked Absent is taken off the day for shared tips in the cage.' : ''}</p></section>`;
  wireExtraTables(view, day);
  const go = (d) => { location.hash = '#/today?d=' + d; };
  document.getElementById('prev').onclick = () => go(C.addDays(day, -1));
  document.getElementById('daypdf').onclick = async (e) => { e.target.disabled = true; try { await dayPdf(day); } catch (er) { toast(er.message, 'err'); } e.target.disabled = false; };
  document.getElementById('next').onclick = () => go(C.addDays(day, 1));
  document.getElementById('dd').onchange = (e) => e.target.value && go(e.target.value);
  view.querySelectorAll('[data-ot]').forEach((b) => b.onclick = () => overtimeDialog(view, day, plan, b.dataset.ot));
  // Actual hours: saved per person and shift code; the same as the plan = nothing kept.
  const saveHours = async (n, code, work) => {
    view.querySelectorAll('[data-wt] select, [data-wt] button').forEach((x) => { x.disabled = true; });
    const cur = D.attend[day], marks = { ...((cur && cur.marks) || {}) }, m = { ...(marks[n] || {}) }, all = { ...(m.work || {}) };
    if (work) all[code] = { ...work, by: me, at: new Date().toISOString() }; else delete all[code];
    if (Object.keys(all).length) m.work = all; else delete m.work;
    if (Object.keys(m).length) marks[n] = m; else delete marks[n];
    try { await save('attend', day, { marks }, cur ? cur._v : 0); toast(work ? `${n}: ${work.start}–${work.end}` : `${n}: back to the planned hours`); } catch (e) { toast(e.message, 'err'); }
    vToday(view);
  };
  view.querySelectorAll('[data-wt]').forEach((w) => {
    const { n, code, ps, pe } = w.dataset, a = w.querySelector('[name=ws]'), b = w.querySelector('[name=we]'), rel = (t) => (C.toMin(t) - 600 + 1440) % 1440;
    const put = (start, end) => saveHours(n, code, start === ps && end === pe ? null : { start, end });
    // A start at or after the end moves the whole shift: same planned length from the new start (at most to 10:00).
    a.onchange = () => { const e = rel(b.value) || 1440; put(a.value, rel(a.value) < e ? b.value : C.hourLabel(Math.min(1440, rel(a.value) + C.hoursOf(ps, pe) * 60))); };
    b.onchange = () => put(a.value, b.value);
    const r = w.querySelector('[data-wreset]'); if (r) r.onclick = () => saveHours(n, code, null);
  });
  view.querySelectorAll('[data-mark]').forEach((b) => b.onclick = async () => {
    const n = b.dataset.n, st = b.dataset.mark, cur = D.attend[day], marks = { ...((cur && cur.marks) || {}) };
    const prev = marks[n] || {};
    if (st === 'late' && prev.status !== 'late') return lateDialog(view, day, plan, n);
    if (prev.status === st) { const { status, in: _in, ...rest } = prev; if (Object.keys(rest).length) marks[n] = rest; else delete marks[n]; }
    else { const { in: _in, ...rest } = prev; marks[n] = { ...rest, status: st }; } // no time for Present: only Late has an arrival time, typed in
    try { await save('attend', day, { marks }, cur ? cur._v : 0); vToday(view); } catch (e) { toast(e.message, 'err'); vToday(view); }
  });
}

// Start and end pickers for the actual hours, every full and half hour of the business day (10:00 → 10:00).
function hoursCtl(name, info, w, edit) {
  const cur = w || info, to = Math.min(1440, cur.to);
  if (!edit) return w ? `<span class="wt changed"><b>${esc(w.start)}–${esc(w.end)}</b> <span class="small muted">planned ${esc(info.start)}–${esc(info.end)}</span></span>` : '';
  const opts = (lo, hi, val) => { const l = []; for (let m = lo; m <= hi; m += 30) l.push(m); if (!l.includes(val)) { l.push(val); l.sort((a, b) => a - b); } return l.map((m) => `<option value="${C.hourLabel(m)}" ${m === val ? 'selected' : ''}>${C.hourLabel(m)}</option>`).join(''); };
  return `<span class="wt ${w ? 'changed' : ''}" data-wt data-n="${esc(name)}" data-code="${esc(info.code)}" data-ps="${esc(info.start)}" data-pe="${esc(info.end)}">
    ${w ? `<span class="small muted">planned ${esc(info.start)}–${esc(info.end)}</span><button class="btn sm" type="button" data-wreset aria-label="Reset ${esc(name)} to the planned hours">Reset</button>` : ''}
    <span class="wtp"><select name="ws" aria-label="Actual start for ${esc(name)}">${opts(0, 1410, cur.from)}</select>–<select name="we" aria-label="Actual end for ${esc(name)}">${opts(Math.floor(cur.from / 30) * 30 + 30, 1440, to)}</select></span></span>`;
}
let tourneyAuto = [];
// Tournament (or other) tables PPM does not record: typed in so they count in the staff comparison.
// Tournament tables are T5, T3, T2, T1 (the order they open in the tournament system).
const TOURNEY_TABLES = ['T5', 'T3', 'T2', 'T1'];
const xtSelect = (val, edit) => `<select name="name" style="width:110px" ${edit ? '' : 'disabled'}>${[...TOURNEY_TABLES, ...(val && !TOURNEY_TABLES.includes(val) ? [val] : [])].map((n) => `<option ${n === val ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>`;
function extraTablesCard(day) {
  const list = (D.days[day] && D.days[day].extraTables) || [], edit = isManager();
  if (!list.length && !edit) return '';
  const auto = !list.length && tourneyAuto.length ? `<p class="small" style="margin:6px 0 0">From the tournament system: ${tourneyAuto.map((r) => `<b>${esc(r.table)}</b> ${C.hourLabel(Math.round(r.from))}–${r.live ? 'now' : C.hourLabel(Math.round(r.to))}`).join(' · ')}. Add tables here only to correct these.</p>` : '';
  return `<section class="card"><div class="row between"><h2>Tournament tables</h2><span class="small muted">Read from the tournament system; type tables here only to correct it. They count like PPM tables for dealers and idle time.</span></div>
    ${auto}<div id="xt" style="margin-top:8px;display:flex;flex-direction:column;gap:6px">${list.map((t, i) => `<div class="row" data-xt="${i}">${xtSelect(t.name || '', edit)}<label class="small">Opened <input type="time" name="start" value="${esc(t.start || '')}" ${edit ? '' : 'disabled'}></label><label class="small">Closed <input type="time" name="end" value="${esc(t.end || '')}" ${edit ? '' : 'disabled'}></label>${edit ? '<button class="btn sm" type="button" data-xtdel>Remove</button>' : ''}</div>`).join('') || (auto ? '' : '<p class="muted small">None for this day.</p>')}</div>
    ${edit ? '<div class="row" style="margin-top:8px"><button class="btn sm" type="button" id="xtadd">+ Add a table</button><button class="btn sm primary" type="button" id="xtsave">Save tables</button><span id="xtm" class="small muted"></span></div>' : ''}</section>`;
}
function wireExtraTables(view, day) {
  const add = document.getElementById('xtadd'); if (!add) return;
  const read = () => [...view.querySelectorAll('[data-xt]')].map((r) => ({ name: r.querySelector('[name=name]').value.trim() || 'Tournament', start: r.querySelector('[name=start]').value, end: r.querySelector('[name=end]').value }));
  const box = document.getElementById('xt');
  add.onclick = () => { const n = view.querySelectorAll('[data-xt]').length; if (!n) box.innerHTML = ''; const used = read().map((t) => t.name), next = TOURNEY_TABLES.find((x) => !used.includes(x)) || TOURNEY_TABLES[0]; const d = document.createElement('div'); d.className = 'row'; d.dataset.xt = n; d.innerHTML = `${xtSelect(next, true)}<label class="small">Opened <input type="time" name="start"></label><label class="small">Closed <input type="time" name="end"></label><button class="btn sm" type="button" data-xtdel>Remove</button>`; box.appendChild(d); d.querySelector('[data-xtdel]').onclick = () => d.remove(); };
  view.querySelectorAll('[data-xtdel]').forEach((b) => b.onclick = () => b.closest('[data-xt]').remove());
  document.getElementById('xtsave').onclick = async () => {
    const list = read(); if (list.some((t) => !t.start || !t.end)) { document.getElementById('xtm').textContent = 'Fill in when each table opened and closed.'; return; }
    const cur = D.days[day], p = clone(cur || planOf(day)); for (const k of Object.keys(p)) if (k.startsWith('_') || k === 'id') delete p[k];
    p.extraTables = list;
    try { await save('day', day, p, cur ? cur._v : 0); toast('Tournament tables saved'); vToday(view); } catch (e) { document.getElementById('xtm').textContent = e.message; }
  };
}

// Mark someone late: when they arrived; the minutes late show straight away.
function lateDialog(view, day, plan, name) {
  const cur = D.attend[day], m = ((cur && cur.marks) || {})[name] || {};
  const start = (C.lateOf(plan, ctx(), name, '00:00') || {}).start || '';
  let dlg = document.getElementById('latedlg'); if (!dlg) { dlg = document.createElement('dialog'); dlg.id = 'latedlg'; document.body.appendChild(dlg); }
  dlg.innerHTML = `<form method="dialog"><h2>Late · ${esc(name)}</h2><p class="sub">${fmtDay(day)} · shift starts ${esc(start || '—')}</p>
    <label class="f">Arrived at<input type="time" name="arrived" required value="${esc((m.status === 'late' && m.in) || (day === bizToday() ? manilaNow().time : start))}"></label>
    <div id="latem" style="font-size:22px;font-weight:700;color:var(--red)"></div>
    <label class="f">Note (optional)<input type="text" name="note" maxlength="200" value="${esc(m.lateNote || '')}"></label>
    <div class="row between"><button class="btn" value="cancel" formnovalidate>Cancel</button><button class="btn primary" type="button" id="lateok">Save</button></div></form>`;
  dlg.showModal(); const f = dlg.querySelector('form');
  const show = () => { const x = C.lateOf(plan, ctx(), name, f.arrived.value); dlg.querySelector('#latem').textContent = x ? (x.minutes ? `LATE ${x.minutes} min` : 'On time') : ''; };
  f.arrived.oninput = show; show();
  dlg.querySelector('#lateok').onclick = async () => {
    if (!f.reportValidity()) return;
    const x = C.lateOf(plan, ctx(), name, f.arrived.value), c = D.attend[day], marks = { ...((c && c.marks) || {}) };
    marks[name] = { ...(marks[name] || {}), status: 'late', in: f.arrived.value, lateMin: x ? x.minutes : 0, lateNote: f.note.value.trim() };
    try { await save('attend', day, { marks }, c ? c._v : 0); dlg.close(); toast(`${name}: LATE ${x ? x.minutes : 0} min`, x && x.minutes ? 'err' : 'ok'); vToday(view); } catch (e) { dlg.querySelector('#latem').textContent = e.message; }
  };
}

// Record overtime: when the person actually left, why, and whether Geraldine or JOY approved it.
function overtimeDialog(view, day, plan, name) {
  const cur = D.attend[day], m = ((cur && cur.marks) || {})[name] || {}, o = m.ot || {};
  const bars = C.timeline(plan, actx((cur && cur.marks) || {})).filter((b) => C.lc(b.name) === C.lc(name)), last = bars.length ? bars.reduce((a, b) => ((b.full ?? b.to) > (a.full ?? a.to) ? b : a)) : null;
  const end = last ? C.hourLabel(last.full ?? last.to) : '', left = last && last.actual && last.to > last.full ? last.end : '';
  let dlg = document.getElementById('otdlg'); if (!dlg) { dlg = document.createElement('dialog'); dlg.id = 'otdlg'; document.body.appendChild(dlg); }
  dlg.innerHTML = `<form method="dialog"><h2>Overtime · ${esc(name)}</h2><p class="sub">${fmtDay(day)} · ${last && last.actual ? 'planned hours are done at' : 'planned shift ends'} ${esc(end || '—')}</p>
    <div class="form"><label class="f">Left at<input type="time" name="until" required value="${esc(o.until || left || (day === bizToday() ? manilaNow().time : ''))}"></label>
    <label class="f">Approved by<select name="approvedBy" required><option value="">Choose…</option>${C.OT_APPROVERS.map((a) => `<option ${o.approvedBy === a ? 'selected' : ''}>${a}</option>`).join('')}</select></label></div>
    <label class="f">Reason<input type="text" name="reason" required minlength="3" maxlength="200" value="${esc(o.reason || '')}" placeholder="e.g. Table 1 ran to 04:30, needed for the close"></label>
    <div id="otm" class="small muted"></div>
    <div class="row between">${m.ot ? '<button class="btn danger" type="button" id="otdel">Remove overtime</button>' : '<span></span>'}<div class="row"><button class="btn" value="cancel" formnovalidate>Cancel</button><button class="btn primary" type="button" id="otok">Save</button></div></div></form>`;
  dlg.showModal(); const f = dlg.querySelector('form');
  const show = () => { const x = C.overtimeOf(plan, actx((cur && cur.marks) || {}), name, f.until.value); dlg.querySelector('#otm').textContent = x ? `Overtime: ${hm(x.minutes)}` : ''; };
  f.until.oninput = show; show();
  const write = async (ot) => {
    const c = D.attend[day], marks = { ...((c && c.marks) || {}) }, prev = { ...(marks[name] || {}) };
    if (ot) prev.ot = ot; else delete prev.ot;
    if (Object.keys(prev).length) marks[name] = prev; else delete marks[name];
    try { await save('attend', day, { marks }, c ? c._v : 0); dlg.close(); toast(ot ? 'Overtime saved' : 'Overtime removed'); vToday(view); } catch (e) { dlg.querySelector('#otm').textContent = e.message; }
  };
  dlg.querySelector('#otok').onclick = () => { if (!f.reportValidity()) return; const x = C.overtimeOf(plan, actx((cur && cur.marks) || {}), name, f.until.value);
    write({ until: f.until.value, minutes: x ? x.minutes : 0, reason: f.reason.value.trim(), approvedBy: f.approvedBy.value, recordedBy: me, at: new Date().toISOString() }); };
  const del = dlg.querySelector('#otdel'); if (del) del.onclick = () => write(null);
}

// ---------- Planner ----------
function personSelect(day, plan, i, roleId, current) {
  const info = C.shiftInfo(plan.shifts[i], D.templates, D.settings, plan.type), wm = C.workMap(plan, D.templates, D.settings);
  const groups = { ok: [], warn: [], no: [] };
  for (const p of D.people) {
    if (p.status === 'inactive' && C.lc(p.name) !== C.lc(current)) continue;
    const a = C.availability(p, day, D.leaves), mine = (wm.get(C.lc(p.name)) || []).filter((x) => !(x.i === i && x.role === roleId && C.lc(p.name) === C.lc(current)));
    const clash = mine.some((x) => x.i === i) ? 'already in this shift' : mine.some((x) => x.from < info.to && info.from < x.to) ? 'in an overlapping shift' : '';
    const skill = C.canDo(p, roleId), why = [!skill && 'not ' + roleName(roleId), a.block, a.warn, clash].filter(Boolean).join(', ');
    const o = `<option value="${esc(p.name)}" ${C.lc(p.name) === C.lc(current) ? 'selected' : ''}>${esc(p.name)}${why ? ' — ' + esc(why) : ''}</option>`;
    (a.block || !skill ? groups.no : a.warn || clash ? groups.warn : groups.ok).push(o);
  }
  return `<option value="">— empty —</option>${groups.ok.join('')}${groups.warn.length ? `<optgroup label="Check first">${groups.warn.join('')}</optgroup>` : ''}${groups.no.length ? `<optgroup label="Not suitable">${groups.no.join('')}</optgroup>` : ''}`;
}
const CODE_BG = ['#E3EDF9', '#DFF3E7', '#FFF1D1', '#F1E4FA', '#FDE7DD', '#E0F2F1', '#ECEFF3', '#FCE4EC'];
const codeBg = (c) => c ? CODE_BG[[...c].reduce((a, x) => a + x.charCodeAt(0), 0) % CODE_BG.length] : '#fff';
const hasCodes = () => D.templates.some((t) => t.open);
async function vPlanner(view) {
  const q = hashParts().q, mon = C.mondayOf(q.get('w') || bizToday()), days = range(mon, C.addDays(mon, 6));
  if (!D || D.from !== C.addDays(mon, -7) || !Object.keys(dirty).length) { await load(C.addDays(mon, -7), C.addDays(mon, 6)); }
  if ((q.get('m') || (hasCodes() ? 'person' : 'shift')) === 'person') return vGrid(view, mon, days);
  return vSlots(view, mon, days);
}
const modeSwitch = (mon, mode) => `<span class="seg noprint"><button type="button" aria-pressed="${mode === 'person'}" onclick="location.hash='#/planner?w=${mon}&m=person'">By person</button><button type="button" aria-pressed="${mode === 'shift'}" onclick="location.hash='#/planner?w=${mon}&m=shift'">By shift</button></span>`;
async function vGrid(view, mon, days) {
  const edit = isManager();
  const plans = Object.fromEntries(days.map((d) => [d, dirty[d] || clone(planOf(d))]));
  const before = Object.fromEntries(range(C.addDays(mon, -7), C.addDays(mon, -1)).filter((d) => D.days[d]).map((d) => [d, D.days[d]]));
  const totals = C.personTotals(days, plans, ctx(), before);
  // The week's staff: on the list on Monday, or planned on a day of the week.
  const people = D.people.filter((p) => C.staffOn(p, mon) || days.some((d) => C.personCode(plans[d], p.name))).slice().sort((a, b) => D.settings.roles.findIndex((r) => r.id === a.roles[0]) - D.settings.roles.findIndex((r) => r.id === b.roles[0]) || a.name.localeCompare(b.name));
  // Each person gets their team's codes (dealer codes for anyone who can deal); an old code stays only where it is already set.
  const byTime = (a, b) => (C.toMin(a.start) - 600 + 1440) % 1440 - (C.toMin(b.start) - 600 + 1440) % 1440;
  const opt = (cur, p) => { const list = hasCodes() ? C.codesFor(p, D.templates).sort((a, b) => ['floor', 'ops', 'dealer'].indexOf(a.team) - ['floor', 'ops', 'dealer'].indexOf(b.team) || byTime(a, b)) : D.templates.filter((t) => !t.retired);
    const curT = cur && !list.some((t) => t.id === cur) ? D.templates.find((t) => t.id === cur) : null;
    return `<option value="">OFF</option>${list.map((t) => `<option value="${esc(t.id)}" ${t.id === cur ? 'selected' : ''} title="${esc(t.name)}">${esc(t.open ? t.id : t.name)} · ${esc(t.start)}–${esc(t.end)}</option>`).join('')}${curT ? `<option value="${esc(cur)}" selected>${esc(cur)} (old)</option>` : cur && !D.templates.some((t) => t.id === cur) ? `<option value="${esc(cur)}" selected>${esc(cur)}</option>` : ''}`; };
  // A person's hours on a day: the shift's own times if it has them (old days), else the code's.
  const hoursOf = (plan, name, code) => { const s = (plan.shifts || []).find((x) => x.tpl === code && Object.values(x.assign || {}).some((l) => (l || []).includes(name))); if (!s) return ''; const i = C.shiftInfo(s, D.templates, D.settings); return i && i.start ? `${i.start}–${i.end}` : ''; };
  // The cell: code on top, hours under it; in edit mode the code list lies over the whole cell.
  const cellBox = (c, hrs, sel) => `<div class="cc"><b>${esc(c || 'OFF')}</b>${hrs ? `<span>(${esc(hrs)})</span>` : ''}${sel || ''}</div>`;
  const issues = Object.fromEntries(days.map((d) => [d, C.checkDay(d, plans[d], ctx()).filter((x) => x.level === 'error')]));
  let lastRole = null;
  view.innerHTML = `${setupBanner()}
    <div class="row between"><div><h1>Planner · week of ${fmtDayY(mon)}</h1><p class="sub">One shift code per person per day, like the Excel schedule. Times of each code are in Shifts &amp; rules. Saving updates Today${D.settings.tipSync ? ' and the cage tip schedule' : ''}.</p></div>
      <div class="row noprint">${modeSwitch(mon, 'person')}<button class="btn sm" id="pw">‹ Week</button><input type="date" id="wd" value="${mon}"><button class="btn sm" id="nw">Week ›</button><button class="btn sm" id="print">Print</button><button class="btn sm" id="halfpdf">Half-month PDF</button></div></div>
    ${edit ? `<div class="row noprint"><button class="btn primary" id="upr" title="The days in the file are replaced: anyone not in the file is OFF">Upload template (replace)</button><button class="btn" id="upx">Upload Excel (add / change)</button><button class="btn" id="tpl">Download Excel template</button><button class="btn" id="imp">Paste from Excel / Google Sheets</button><button class="btn" id="copy">Copy last week</button>${codeLegend()}</div>` : '<div class="msg">Only managers can change the plan.</div>'}
    <div class="card" style="padding:10px"><div class="tbl"><table class="pgrid"><thead><tr><th>Name</th>${days.map((d) => { const p = plans[d]; return `<th class="${p.type === 'tournament' ? 'tour' : p.type === 'closed' ? 'closed' : ''}"><div><a href="#/today?d=${d}" title="Open the hour-by-hour chart">${C.WD[C.weekday(d)]} ${+d.slice(5, 7)}/${+d.slice(8)}</a></div>${dirty[d] ? '<div><span class="chip blue">changed</span></div>' : D.days[d] ? '' : '<div><span class="chip amber">not saved</span></div>'}
        ${edit ? `<select data-type="${d}" aria-label="Day type ${d}">${C.DAY_TYPES.map((t) => `<option value="${t.id}" ${t.id === p.type ? 'selected' : ''}>${t.name.split(' ')[0]}</option>`).join('')}</select>` : `<div>${typeChip(p.type)}</div>`}</th>`; }).join('')}<th class="num">Days</th><th class="num">Hours</th></tr></thead><tbody>
    ${people.map((p) => { const head = p.roles[0] !== lastRole ? `<tr class="grp"><td colspan="${days.length + 3}">${esc(roleName(p.roles[0]))}</td></tr>` : ''; lastRole = p.roles[0]; const t = totals.find((x) => x.name === p.name) || { days: 0, hours: 0, warn: [] };
      return head + `<tr><td class="pn"><b>${esc(p.name)}</b>${p.roles.length > 1 ? `<div class="small muted">+ ${p.roles.slice(1).map(roleName).map(esc).join(', ')}</div>` : ''}</td>${days.map((d) => { const c = C.personCode(plans[d], p.name), a = C.availability(p, d, D.leaves), closed = plans[d].type === 'closed';
        return `<td class="cell" style="background:${closed ? '#F4F5F7' : codeBg(c)}" title="${esc(a.block || a.warn || '')}">${cellBox(c, c ? hoursOf(plans[d], p.name, c) : '', edit && !closed ? `<select data-d="${d}" data-p="${esc(p.id)}" aria-label="${esc(p.name)} ${d}">${opt(c, p)}</select>` : '')}${a.block || a.warn ? `<div class="small" style="color:${a.block ? 'var(--red)' : 'var(--amber)'}">${esc(a.block || a.warn)}</div>` : ''}</td>`; }).join('')}
        <td class="num">${t.days}</td><td class="num" ${t.warn.length ? `title="${esc(t.warn.join(' · '))}" style="color:var(--red);font-weight:700"` : ''}>${t.hours}${t.warn.length ? ' ⚠' : ''}</td></tr>`; }).join('')}
    </tbody><tfoot><tr><td><b>Head count</b></td>${days.map((d) => `<td class="num"><b>${C.workMap(plans[d], D.templates, D.settings).size}</b></td>`).join('')}<td></td><td></td></tr>
      <tr><td><b>Coverage</b></td>${days.map((d) => `<td>${plans[d].type === 'closed' ? '' : issues[d].length ? `<a href="#/today?d=${d}" class="chip red" title="${esc(issues[d].map((x) => x.text).join('\n'))}">${issues[d].length} gap${issues[d].length > 1 ? 's' : ''}</a>` : '<span class="chip green">OK</span>'}</td>`).join('')}<td></td><td></td></tr></tfoot></table></div></div>
    ${totals.some((t) => t.warn.length) ? `<p class="small" style="color:var(--red);margin:0">⚠ ${totals.filter((t) => t.warn.length).map((t) => `${esc(t.name)}: ${t.warn.map(esc).join(', ')}`).join(' · ')}</p>` : ''}
    ${days.some((d) => issues[d].length) ? `<section class="card"><h2>Gaps this week</h2><div class="issues">${days.filter((d) => issues[d].length).map((d) => `<div><b>${fmtDay(d)}</b>: ${issues[d].map((x) => esc(x.text)).join(' · ')}</div>`).join('')}</div><p class="small muted">Open a day (click its date) to see the hour-by-hour chart.</p></section>` : ''}
    <dialog id="dlg"></dialog>
    ${edit ? `<div class="sticky-save"><button class="btn primary" id="saveAll" ${Object.keys(dirty).length ? '' : 'disabled'}>Save ${Object.keys(dirty).length || ''} changed day(s)</button>${Object.keys(dirty).length ? '<button class="btn" id="undo">Undo changes</button>' : ''}<span class="small muted">Unsaved days are not used by Today or the cage.</span></div>` : ''}`;
  const goWeek = (w) => { if (Object.keys(dirty).length && !confirm('Changes on this week are not saved. Leave them?')) return; dirty = {}; location.hash = '#/planner?w=' + w + '&m=person'; };
  document.getElementById('pw').onclick = () => goWeek(C.addDays(mon, -7));
  document.getElementById('nw').onclick = () => goWeek(C.addDays(mon, 7));
  document.getElementById('wd').onchange = (e) => e.target.value && goWeek(C.mondayOf(e.target.value));
  document.getElementById('print').onclick = () => window.print();
  document.getElementById('halfpdf').onclick = () => halfMonthDialog(mon);
  if (!edit) return;
  view.querySelectorAll('select[data-d]').forEach((sel) => sel.onchange = () => { const d = sel.dataset.d, p = D.people.find((x) => x.id === sel.dataset.p); dirty[d] = C.setPersonShift(dirty[d] || plans[d], p, sel.value, D.templates); vGrid(view, mon, days); });
  view.querySelectorAll('select[data-type]').forEach((sel) => sel.onchange = () => { const d = sel.dataset.type, p = clone(dirty[d] || plans[d]);
    if (sel.value === 'closed' && C.workMap(p, D.templates, D.settings).size && !confirm('Close this day and take everyone off it?')) { sel.value = p.type; return; }
    p.type = sel.value; if (p.type === 'closed') p.shifts = []; dirty[d] = p; vGrid(view, mon, days); });
  document.getElementById('copy').onclick = () => { let n = 0; for (const d of days) { const src = D.days[C.addDays(d, -7)]; if (!src) continue; const p = clone(src); for (const k of Object.keys(p)) if (k.startsWith('_') || k === 'id') delete p[k]; dirty[d] = p; n++; } n ? vGrid(view, mon, days) : toast('Nothing saved last week to copy.', 'err'); };
  const saveDays = async (list) => { const errs = []; let ok = 0;
    for (const d of list) { const p = clone(dirty[d]); for (const k of Object.keys(p)) if (k.startsWith('_') || k === 'id') delete p[k];
      try { await save('day', d, p, D.days[d] ? D.days[d]._v : 0); delete dirty[d]; ok++; } catch (e) { errs.push(fmtDay(d) + ': ' + e.message); } }
    await load(C.addDays(mon, -7), C.addDays(mon, 6)); await vGrid(view, mon, days); errs.length ? toast(errs.join(' · '), 'err') : toast(`Saved ${ok} day(s).`); };
  const sa = document.getElementById('saveAll'); if (sa) sa.onclick = () => saveDays(Object.keys(dirty).sort());
  const un = document.getElementById('undo'); if (un) un.onclick = () => { dirty = {}; vGrid(view, mon, days); };
  document.getElementById('imp').onclick = () => importDialog(view);
  document.getElementById('upx').onclick = () => importDialog(view, true);
  document.getElementById('upr').onclick = () => importDialog(view, true, true);
  document.getElementById('tpl').onclick = () => templateDialog(mon);
}
// The current codes and their times, one line.
const byStart = (a, b) => (C.toMin(a.start) - 600 + 1440) % 1440 - (C.toMin(b.start) - 600 + 1440) % 1440;
const codeLegend = () => { const t = D.templates.filter((x) => x.open && !x.retired).sort(byStart); return t.length ? `<span class="small muted">${C.TEAMS.map((tm) => t.filter((x) => (x.team || 'ops') === tm.id)).filter((l) => l.length).map((l) => l.map((x) => `<b>${esc(x.id)}</b> ${esc(x.start)}–${esc(x.end)}`).join(' · ')).join(' &nbsp;|&nbsp; ')}</span>` : ''; };
// Download the schedule as an Excel file to fill in: staff list, dates, today's plan, a code list in every cell.
function templateDialog(mon) {
  const dlg = document.getElementById('dlg');
  dlg.innerHTML = `<form method="dialog"><h2>Excel template</h2><p class="sub">An Excel file with everyone on the staff list and one column per day, already filled with what is planned. Fill in one code per person per day (each cell has a list of the codes), then come back and press <b>Upload Excel</b>.</p>
    <div class="form"><label class="f">From<input type="date" name="from" value="${mon}" required></label><label class="f">To<input type="date" name="to" value="${C.addDays(mon, 13)}" required></label></div><div id="tm"></div>
    <div class="row between"><button class="btn" value="cancel" formnovalidate>Cancel</button><button class="btn primary" type="button" id="tok">Download</button></div></form>`;
  dlg.showModal(); const f = dlg.querySelector('form');
  dlg.querySelector('#tok').onclick = async () => {
    const from = f.from.value, to = f.to.value, msg = dlg.querySelector('#tm');
    if (!from || !to || from > to) return msg.innerHTML = '<div class="msg err">Pick a From day before the To day.</div>';
    if (Date.parse(to) - Date.parse(from) > 62 * 864e5) return msg.innerHTML = '<div class="msg err">Up to 63 days in one file.</div>';
    try {
      const r = await api('/staffing?' + new URLSearchParams({ from, to })), plans = Object.fromEntries(r.days.map((x) => [x.id, x]));
      const bytes = writeXlsx(C.scheduleTemplate({ days: range(from, to), people: r.people, plans, templates: r.templates, settings: r.settings }));
      const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
      a.download = `Everest schedule ${from} to ${to}.xlsx`; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
      dlg.close();
    } catch (e) { msg.innerHTML = `<div class="msg err">${esc(e.message)}</div>`; }
  };
}
// Paste the schedule from Excel / Google Sheets: names + one code per day. Saves each day straight away.
// replace: the days in the file get only what the file says (anyone not in it is OFF); day type, note and tournament tables stay.
function importDialog(view, file, replace) {
  const dlg = document.getElementById('dlg');
  dlg.innerHTML = `<form method="dialog"><h2>${replace ? 'Upload the template · replace these days' : file ? 'Upload the Excel schedule' : 'Paste the schedule'}</h2>
    ${replace ? '<div class="msg warn">Every day in the file is replaced by the file: anyone not in it is OFF on those days. Day type, notes and tournament tables stay.</div>' : ''}
    ${file ? `<p class="sub">Choose the .xlsx file (the Excel template, or the schedule with a date row and a Name column). The first sheet is read. Codes must match the shift codes in Shifts &amp; rules; OFF, - or empty = off.</p>
    <input type="file" id="if" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet">`
    : `<p class="sub">In Excel or Google Sheets, select the table from the date row down to the last person (names and codes), copy, and paste here. Codes must match the shift codes in Shifts &amp; rules; OFF, - or empty = off.</p>
    <textarea id="ip" rows="8" placeholder="Name   12/1   12/2 …"></textarea>`}<div id="iv"></div>
    <div class="row between"><button class="btn" value="cancel" formnovalidate>Cancel</button><button class="btn primary" type="button" id="iok" disabled>Save these days</button></div></form>`;
  dlg.showModal();
  let parsed = null; const year = +bizToday().slice(0, 4);
  const show = (rows) => {
    try {
      parsed = C.parseSheet(rows, D.people, D.templates, year, bizToday()); const ppl = new Set(parsed.entries.map((x) => x.person.name));
      // Wrong year (Jan 2026 typed for Jan 2027): days in the past, or a weekday row that does not match, need a tick before saving.
      const past = parsed.days.filter((d) => d < bizToday()), wrong = parsed.weekdayOff;
      const dateWarn = past.length || wrong.length ? `<div class="msg err" style="margin-top:6px"><b>Check the year in the file.</b> ${past.length ? `${past.length} of ${parsed.days.length} days are in the past (${fmtDayY(past[0])}${past.length > 1 ? ' → ' + fmtDayY(past[past.length - 1]) : ''}). ` : ''}${wrong.length ? `The weekdays in the file do not match the dates: ${wrong.slice(0, 2).map((x) => `${fmtDayY(x.day)} is written as ${esc(x.text)}`).join(', ')}${wrong.length > 2 ? '…' : ''}. ` : ''}Correct the dates in Excel and upload again.
        <label style="display:block;margin-top:6px"><input type="checkbox" id="idok"> The dates are right, save to ${fmtDayY(parsed.days[0])} → ${fmtDayY(parsed.days[parsed.days.length - 1])}</label></div>` : '';
      dlg.querySelector('#iv').innerHTML = `<div class="msg ok">${parsed.days.length} days (<b>${fmtDayY(parsed.days[0])} → ${fmtDayY(parsed.days[parsed.days.length - 1])}</b>), ${ppl.size} people.</div>${dateWarn}
        ${parsed.unknownRows.length ? `<div class="msg warn">Not in the staff list yet. Tick who to add (role from the DEPT column; untick anyone who should be left out):<div class="row" style="margin-top:6px">${parsed.unknownRows.map((u, k) => `<label><input type="checkbox" data-new="${k}" ${u.codes.some(([, c]) => c) ? 'checked' : ''}> ${esc(u.name)} <span class="small">(${esc(roleName(C.roleFromDept(u.dept)[0]))})</span></label>`).join('')}</div></div>` : ''}
        ${parsed.unknownCodes.length ? `<div class="msg warn">Unknown codes (counted as off): ${parsed.unknownCodes.map(esc).join(', ')}. Add them in Shifts &amp; rules first.</div>` : ''}
        ${parsed.oldCodes.length ? `<div class="msg warn">Old codes no longer used: ${parsed.oldCodes.map(esc).join(', ')}. They are saved with their old times; change them to the current codes (${C.SHIFT_CODES.map((c) => c.id).join(', ')}) if this is a new schedule.</div>` : ''}
        <p class="small muted">${replace ? `Replaces ${parsed.days.length} days. Anyone not in the file is OFF on those days.` : 'Only the people in the paste are changed on those days; everyone else stays as planned.'}</p>`;
      const tick = dlg.querySelector('#idok'), ready = () => { dlg.querySelector('#iok').disabled = (!parsed.entries.length && !parsed.unknownRows.length) || !!(tick && !tick.checked); };
      if (tick) tick.onchange = ready; ready();
    } catch (er) { parsed = null; dlg.querySelector('#iv').innerHTML = `<div class="msg err">${esc(er.message)}</div>`; dlg.querySelector('#iok').disabled = true; }
  };
  if (file) dlg.querySelector('#if').onchange = async (e) => { const fl = e.target.files[0]; if (!fl) return;
    try { show(await readXlsx(await fl.arrayBuffer())); } catch (er) { parsed = null; dlg.querySelector('#iv').innerHTML = `<div class="msg err">${esc(er.message)}</div>`; dlg.querySelector('#iok').disabled = true; } };
  else dlg.querySelector('#ip').oninput = (e) => show(e.target.value.replace(/\r/g, '').split('\n').map((l) => l.split('\t')));
  dlg.querySelector('#iok').onclick = async () => {
    const from = parsed.days[0], to = parsed.days[parsed.days.length - 1];
    for (const cb of dlg.querySelectorAll('[data-new]:checked')) { // add the new people first, then put them on the plan
      const u = parsed.unknownRows[+cb.dataset.new], person = { name: u.name, roles: C.roleFromDept(u.dept), employer: 'Everest', fixedOff: [], status: 'active', note: u.dept ? 'From the schedule: ' + u.dept : '', aliases: [] };
      try { await save('person', slug(u.name), person, 0); } catch (er) { toast(u.name + ': ' + er.message, 'err'); continue; }
      for (const [d, code] of u.codes) parsed.entries.push({ person, day: d, code });
    }
    const cur = await api('/staffing?' + new URLSearchParams({ from, to })), have = Object.fromEntries(cur.days.map((x) => [x.id, x]));
    const errs = [];
    for (const d of parsed.days) {
      let p = have[d] ? clone(have[d]) : { type: 'regular', shifts: [] }; const v = have[d] ? have[d]._v : 0;
      for (const k of Object.keys(p)) if (k.startsWith('_') || k === 'id') delete p[k];
      if (replace) p.shifts = []; // start the day empty: only the file's people work
      for (const e of parsed.entries.filter((x) => x.day === d)) p = C.setPersonShift(p, e.person, e.code, D.templates);
      try { await save('day', d, p, v); } catch (er) { errs.push(fmtDay(d) + ': ' + er.message); }
    }
    dlg.close(); dirty = {}; errs.length ? toast(errs.join(' · '), 'err') : toast(`${replace ? 'Replaced' : 'Saved'} ${parsed.days.length} days: ${fmtDayY(from)} → ${fmtDayY(to)}.`);
    location.hash = '#/planner?w=' + C.mondayOf(from) + '&m=person'; if (hashParts().q.get('w') === C.mondayOf(from)) render();
  };
}
async function vSlots(view, mon, days) {
  const edit = isManager();
  const plans = Object.fromEntries(days.map((d) => [d, dirty[d] || clone(planOf(d))]));
  const before = Object.fromEntries(range(C.addDays(mon, -7), C.addDays(mon, -1)).filter((d) => D.days[d]).map((d) => [d, D.days[d]]));
  const totals = C.personTotals(days, plans, ctx(), before).filter((p) => p.days || p.warn.length);
  const issueCount = days.reduce((a, d) => a + C.checkDay(d, plans[d], ctx()).filter((x) => x.level === 'error').length, 0);
  const tplOptions = (cur) => D.templates.filter((t) => !t.retired || t.id === cur).map((t) => `<option value="${esc(t.id)}" ${t.id === cur ? 'selected' : ''}>${esc(t.name)} ${esc(t.start)}–${esc(t.end)}</option>`).join('');
  view.innerHTML = `${setupBanner()}
    <div class="row between"><div><h1>Planner · week of ${fmtDayY(mon)}</h1><p class="sub">Pick who works each place. Each shift needs the roles set in Shifts &amp; rules; dealers = tables + ${D.settings.dealerExtra}. ${D.settings.tipSync ? 'Saving a day also updates the cage tip schedule.' : ''}</p></div>
      <div class="row noprint">${modeSwitch(mon, 'shift')}<button class="btn sm" id="pw">‹ Week</button><input type="date" id="wd" value="${mon}"><button class="btn sm" id="nw">Week ›</button><button class="btn sm" id="print">Print</button></div></div>
    ${edit ? `<div class="row noprint"><button class="btn" id="auto">Auto-fill empty places</button><button class="btn" id="copy">Copy last week's people</button><button class="btn" id="tables">Suggest tables from history</button><span class="small muted" id="sugmsg"></span></div>` : '<div class="msg">Only managers can change the plan.</div>'}
    <div class="${issueCount ? 'msg err' : 'msg ok'}">${issueCount ? `${issueCount} problem(s) this week — shown in red under each day.` : 'Every place this week is covered.'}</div>
    <div id="days" style="display:flex;flex-direction:column;gap:10px">${days.map((d) => {
      const p = plans[d], iss = C.checkDay(d, p, ctx()), wk = C.weekday(d) === 0 || C.weekday(d) === 6;
      return `<section class="day ${p.type === 'closed' ? 'closed' : ''} ${dirty[d] ? 'dirty' : ''}" data-day="${d}">
        <div class="dayhead"><span class="date">${fmtDay(d)}${wk ? ' <span class="chip">weekend</span>' : ''}</span>
          ${edit ? `<select data-type aria-label="Day type for ${d}">${C.DAY_TYPES.map((t) => `<option value="${t.id}" ${t.id === p.type ? 'selected' : ''}>${t.name}</option>`).join('')}</select>` : typeChip(p.type)}
          ${D.days[d] ? '' : '<span class="chip amber">not saved</span>'}${dirty[d] ? '<span class="chip blue">changed</span>' : ''}
          ${edit && p.type !== 'closed' ? `<select data-addshift class="noprint" aria-label="Add a shift"><option value="">+ Add shift</option>${tplOptions('')}</select>` : ''}
          <input type="text" data-note placeholder="Note (event, VIP…)" value="${esc(p.note || '')}" ${edit ? '' : 'disabled'} style="flex:1;min-width:140px"></div>
        ${p.type === 'closed' ? '' : p.shifts.map((s, i) => {
          const info = C.shiftInfo(s, D.templates, D.settings, p.type);
          return `<div class="shift" data-i="${i}"><div class="sh"><b>${esc(info.name)}</b><span class="muted">${info.start}–${info.end} · ${info.hours} h</span>
            <label class="small">Tables <input type="number" min="0" max="10" data-tables value="${info.tables}" style="width:62px;height:30px" ${edit ? '' : 'disabled'}></label>
            <span class="small muted" data-sug="${i}"></span>
            ${edit ? `<button class="btn sm noprint" data-rmshift title="Remove this shift">Remove</button>` : ''}</div>
            <div class="roles">${Object.entries(info.need).filter(([r, n]) => n > 0 || ((s.assign || {})[r] || []).length).map(([r, n]) => {
              const names = ((s.assign || {})[r] || []).filter(Boolean), have = names.length, rows = Math.max(n, have);
              return `<div class="role ${have < n ? 'short' : have > n ? 'over' : ''}" data-role="${esc(r)}"><div class="rh"><span>${esc(roleName(r))}</span><span>${have}/${n}</span></div>
                ${Array.from({ length: rows }, (_, k) => edit ? `<select data-slot="${k}" aria-label="${esc(roleName(r))} ${k + 1}">${personSelect(d, p, i, r, names[k] || '')}</select><span class="pn">${esc(names[k] || '—')}</span>` : `<div>${esc(names[k] || '—')}</div>`).join('')}
                ${edit ? `<button class="btn sm noprint" data-addslot type="button" style="height:26px">+ one more</button>` : ''}</div>`;
            }).join('')}</div></div>`;
        }).join('')}
        ${iss.length ? `<div class="issues">${iss.map((x) => `<div class="${x.level === 'error' ? 'e' : 'w'}">• ${esc(x.text)}</div>`).join('')}</div>` : ''}
      </section>`;
    }).join('')}</div>
    <section class="card"><h2>This week per person</h2><div class="tbl"><table><tr><th>Name</th><th class="num">Days</th><th class="num">Hours</th><th>Roles</th><th>Days off</th><th>Check</th></tr>
      ${totals.map((p) => `<tr><td>${esc(p.name)}</td><td class="num">${p.days}</td><td class="num">${p.hours}</td><td>${Object.entries(p.byRole).map(([r, n]) => `<span class="chip">${esc(roleName(r))} ×${n}</span>`).join('')}</td><td class="small">${days.filter((d) => !p.worked.includes(d)).map((d) => C.WD[C.weekday(d)]).join(', ') || '<span style="color:var(--red)">none</span>'}</td><td>${p.warn.map((w) => `<span class="chip red">${esc(w)}</span>`).join('')}</td></tr>`).join('') || '<tr><td colspan="6" class="muted">Nobody planned yet.</td></tr>'}
      ${activePeople(mon).filter((p) => !totals.some((t) => t.name === p.name)).length ? `<tr><td colspan="6" class="small muted">Not planned this week: ${activePeople(mon).filter((p) => !totals.some((t) => t.name === p.name)).map((p) => esc(p.name)).join(', ')}</td></tr>` : ''}</table></div></section>
    ${edit ? `<div class="sticky-save"><button class="btn primary" id="saveAll" ${Object.keys(dirty).length ? '' : 'disabled'}>Save ${Object.keys(dirty).length || ''} changed day(s)</button><button class="btn" id="saveWeek">Save the whole week</button>${Object.keys(dirty).length ? '<button class="btn" id="undo">Undo changes</button>' : ''}<span class="small muted">Unsaved days are not used by Today or the cage.</span></div>` : ''}`;

  const goWeek = (w) => { if (Object.keys(dirty).length && !confirm('Changes on this week are not saved. Leave them?')) return; dirty = {}; location.hash = '#/planner?w=' + w + '&m=shift'; };
  document.getElementById('pw').onclick = () => goWeek(C.addDays(mon, -7));
  document.getElementById('nw').onclick = () => goWeek(C.addDays(mon, 7));
  document.getElementById('wd').onchange = (e) => e.target.value && goWeek(C.mondayOf(e.target.value));
  document.getElementById('print').onclick = () => window.print();
  if (!edit) return;
  const touch = (d, fn) => { const p = dirty[d] || clone(plans[d]); fn(p); dirty[d] = p; vSlots(view, mon, days); };
  view.querySelectorAll('section.day').forEach((sec) => {
    const d = sec.dataset.day;
    sec.querySelector('[data-type]').onchange = (e) => {
      const t = e.target.value, cur = plans[d], has = cur.shifts.some((s) => Object.values(s.assign || {}).some((n) => n.length));
      if (t === 'closed' && has && !confirm('Close this day and remove everyone from it?')) { e.target.value = cur.type; return; }
      touch(d, (p) => {
        if (t === 'closed') { p.type = 'closed'; p.shifts = []; return; }
        const fresh = C.newPlan(t, D.templates);
        for (const s of fresh.shifts) { const old = p.shifts.find((x) => x.tpl === s.tpl); if (old) { Object.assign(s, old); delete s.tables; } } // tables follow the new day type
        for (const old of p.shifts) if (!fresh.shifts.some((s) => s.tpl === old.tpl) && Object.values(old.assign || {}).some((n) => n.length)) fresh.shifts.push(old);
        p.type = t; p.shifts = fresh.shifts;
      });
    };
    sec.querySelector('[data-note]').onchange = (e) => touch(d, (p) => { p.note = e.target.value.slice(0, 200); });
    const add = sec.querySelector('[data-addshift]'); if (add) add.onchange = (e) => e.target.value && touch(d, (p) => { p.shifts.push({ tpl: e.target.value, assign: {} }); });
    sec.querySelectorAll('.shift').forEach((sh) => {
      const i = +sh.dataset.i;
      sh.querySelector('[data-tables]').onchange = (e) => touch(d, (p) => { p.shifts[i].tables = Math.max(0, Math.min(10, +e.target.value || 0)); });
      sh.querySelector('[data-rmshift]').onclick = () => { if (confirm('Remove this shift and the people in it?')) touch(d, (p) => { p.shifts.splice(i, 1); }); };
      sh.querySelectorAll('.role').forEach((ro) => {
        const r = ro.dataset.role;
        ro.querySelectorAll('[data-slot]').forEach((sel) => sel.onchange = () => touch(d, (p) => { const s = p.shifts[i]; s.assign = s.assign || {}; const l = (s.assign[r] || []).slice(); l[+sel.dataset.slot] = sel.value; s.assign[r] = l.filter(Boolean); }));
        ro.querySelector('[data-addslot]').onclick = () => touch(d, (p) => { const s = p.shifts[i]; s.need = { ...(s.need || {}), [r]: C.shiftInfo(s, D.templates, D.settings, p.type).need[r] + 1 }; });
      });
    });
  });
  document.getElementById('auto').onclick = () => {
    const { plans: filled, unfilled } = C.autoFill(days, plans, ctx(), before);
    for (const d of days) if (JSON.stringify(filled[d]) !== JSON.stringify(plans[d])) dirty[d] = filled[d];
    vSlots(view, mon, days).then(() => { if (unfilled.length) toast('Could not fill: ' + unfilled.map((u) => fmtDay(u.day) + ' ' + u.text).join(' · '), 'err'); else toast('Filled. Check and save.'); });
  };
  document.getElementById('copy').onclick = () => {
    let n = 0;
    for (const d of days) { const src = D.days[C.addDays(d, -7)]; if (!src) continue; const p = clone(src); for (const k of Object.keys(p)) if (k.startsWith('_') || k === 'id') delete p[k]; p.note = ''; dirty[d] = p; n++; }
    if (!n) return toast('Nothing saved last week to copy.', 'err');
    vSlots(view, mon, days).then(() => toast(`Copied ${n} day(s). People on leave or off are flagged in red — check and save.`));
  };
  document.getElementById('tables').onclick = async () => {
    const m = document.getElementById('sugmsg'); m.textContent = 'Reading the last 6 weeks…';
    try {
      const st = await api('/staffing/stats?' + new URLSearchParams({ from: mon, to: mon, weeks: 6 }));
      m.textContent = 'Suggested from the average tables open (last 6 weeks, same weekday). Click a suggestion to use it.';
      view.querySelectorAll('section.day').forEach((sec) => { const d = sec.dataset.day, p = plans[d]; sec.querySelectorAll('[data-sug]').forEach((el) => {
        const i = +el.dataset.sug, info = C.shiftInfo(p.shifts[i], D.templates, D.settings, p.type), n = C.suggestTables(st.byWeekday[C.weekday(d)], st.startHour, info);
        if (n == null) return; el.innerHTML = `<button class="btn sm" type="button">History: ${n} table${n === 1 ? '' : 's'}</button>`; el.firstChild.onclick = () => touch(d, (pp) => { pp.shifts[i].tables = n; });
      }); });
    } catch (e) { m.textContent = e.message; }
  };
  const saveDays = async (list) => {
    let ok = 0, tipsOff = 0; const errs = [];
    for (const d of list) {
      const p = clone(dirty[d] || plans[d]); for (const k of Object.keys(p)) if (k.startsWith('_') || k === 'id') delete p[k];
      try { const r = await save('day', d, p, D.days[d] ? D.days[d]._v : 0); ok++; delete dirty[d]; if (r.tips && r.tips.synced) tipsOff++; } catch (e) { errs.push(fmtDay(d) + ': ' + e.message); }
    }
    await load(C.addDays(mon, -7), C.addDays(mon, 6)); await vSlots(view, mon, days);
    errs.length ? toast(errs.join(' · '), 'err') : toast(`Saved ${ok} day(s)${tipsOff ? '; cage tip schedule updated' : ''}.`);
  };
  const sa = document.getElementById('saveAll'); if (sa) sa.onclick = () => saveDays(Object.keys(dirty).sort());
  document.getElementById('saveWeek').onclick = () => saveDays(days);
  const un = document.getElementById('undo'); if (un) un.onclick = () => { dirty = {}; vSlots(view, mon, days); };
}

// ---------- Staff ----------
const ROSTER_GUESS = [[/senior dealer|dealer/i, ['dealer']], [/floor/i, ['floor', 'reception']], [/cage|cashier/i, ['cage']], [/service|fnb|f&b/i, ['service']], [/admin|supervisor|manager/i, ['floor', 'reception']], [/recep/i, ['reception']]];
async function vStaff(view) {
  await load(bizToday(), bizToday());
  const edit = isManager(), rosterNames = D.tipRoster.flatMap((g) => g.names);
  const inDir = (n) => D.people.some((p) => C.lc(p.tipName || p.name) === C.lc(n));
  const missing = rosterNames.filter((n) => !inDir(n));
  const byRole = D.settings.roles.map((r) => [r, activePeople().filter((p) => C.canDo(p, r.id))]);
  view.innerHTML = `${setupBanner()}
    <div class="row between"><div><h1>Staff</h1><p class="sub">Everyone who can be scheduled and what they can do. The first role is their main job; the others are what they can cover.</p></div>
    ${edit ? `<div class="row"><button class="btn primary" id="add">Add a person</button>${missing.length ? `<button class="btn" id="imp">Import ${missing.length} from tip roster</button>` : ''}</div>` : ''}</div>
    ${missing.length ? `<div class="msg warn">On the cage tip roster but not here: ${missing.map(esc).join(', ')}. Until they are added, the planner cannot schedule them and the cage counts them as working every day.</div>` : ''}
    <div class="grid">${byRole.map(([r, ps]) => `<div class="tile"><div class="k">${esc(r.name)}</div><div class="v">${ps.length}</div><div class="small muted">${ps.map((p) => esc(p.name)).join(', ') || '—'}</div></div>`).join('')}</div>
    <section class="card"><div class="tbl"><table><tr><th>Name</th><th>Can do</th><th>Employer</th><th>Usual day off</th><th>Tip roster</th><th>Status</th><th>Note</th></tr>
    ${D.people.map((p) => `<tr ${edit ? `class="click" data-id="${esc(p.id)}" style="cursor:pointer"` : ''}><td><b>${esc(p.name)}</b>${p.tipName && p.tipName !== p.name ? `<div class="small muted">tips as ${esc(p.tipName)}</div>` : ''}${p.noAllowance ? '<div><span class="chip amber">No allowance</span></div>' : ''}${p.flexible ? '<div><span class="chip blue">Flexible</span></div>' : ''}</td>
      <td>${(p.roles || []).map((r, k) => `<span class="chip ${k === 0 ? 'dark' : ''}">${esc(roleName(r))}</span>`).join('')}</td><td>${esc(p.employer || 'Everest')}</td>
      <td>${(p.fixedOff || []).map((w) => C.WD[w]).join(', ') || '—'}</td><td>${rosterNames.some((n) => C.lc(n) === C.lc(p.tipName || p.name)) ? '<span class="chip green">✓</span>' : '<span class="chip">not on it</span>'}</td>
      <td>${p.status === 'inactive' ? '<span class="chip red">inactive</span>' : p.lastDay && p.lastDay < bizToday() ? `<span class="chip">left ${esc(fmtDay(p.lastDay))}</span>` : '<span class="chip green">active</span>'}${p.lastDay && p.lastDay >= bizToday() ? `<div class="small muted">last day ${esc(fmtDay(p.lastDay))}</div>` : ''}</td><td class="small">${esc(p.note || '')}</td></tr>`).join('') || '<tr><td colspan="7" class="muted">No staff yet.</td></tr>'}</table></div></section>
    <dialog id="dlg"></dialog>`;
  if (!edit) return;
  const dlg = document.getElementById('dlg');
  const open = (p) => {
    const isNew = !p; p = p || { name: '', roles: [], status: 'active', employer: 'Everest', fixedOff: [] };
    dlg.innerHTML = `<form method="dialog"><h2>${isNew ? 'Add a person' : 'Edit ' + esc(p.name)}</h2>
      <div class="form"><label class="f">Name<input type="text" name="name" value="${esc(p.name)}" required maxlength="40"></label>
      <label class="f">Name on the tip roster (if different)<input type="text" name="tipName" value="${esc(p.tipName || '')}" maxlength="40" list="rl"></label><datalist id="rl">${rosterNames.map((n) => `<option value="${esc(n)}">`).join('')}</datalist>
      <label class="f">Main job<select name="main">${D.settings.roles.map((r) => `<option value="${esc(r.id)}" ${(p.roles || [])[0] === r.id ? 'selected' : ''}>${esc(r.name)}</option>`).join('')}</select></label>
      <label class="f">Employer<select name="employer">${['Everest', 'Archer', 'Other'].map((x) => `<option ${x === (p.employer || 'Everest') ? 'selected' : ''}>${x}</option>`).join('')}</select></label></div>
      <fieldset style="border:1px solid var(--line);border-radius:10px"><legend class="small">Can also cover</legend><div class="row">${D.settings.roles.map((r) => `<label><input type="checkbox" name="role" value="${esc(r.id)}" ${(p.roles || []).includes(r.id) ? 'checked' : ''}> ${esc(r.name)}</label>`).join('')}</div></fieldset>
      <fieldset style="border:1px solid var(--line);border-radius:10px"><legend class="small">Usual day off (auto-fill avoids it)</legend><div class="row">${C.WD.map((w, k) => `<label><input type="checkbox" name="off" value="${k}" ${(p.fixedOff || []).includes(k) ? 'checked' : ''}> ${w}</label>`).join('')}</div></fieldset>
      <label><input type="checkbox" name="flexible" ${p.flexible ? 'checked' : ''}> Flexible: not counted in staff usage <span class="small muted">(e.g. a manager who comes and goes as needed; no idle time is counted for them)</span></label>
      <label><input type="checkbox" name="noAllow" ${p.noAllowance ? 'checked' : ''}> No daily allowance 不拿津貼 <span class="small muted">(still on the schedule; Reports shows 0 allowance days)</span></label>
      <div class="form"><label class="f">Last day 最後上班日 <span class="small muted">(after this week they no longer show in the planner)</span><input type="date" name="lastDay" value="${esc(p.lastDay || '')}"></label>
      <label class="f">Status<select name="status"><option value="active">Active</option><option value="inactive" ${p.status === 'inactive' ? 'selected' : ''}>Inactive (left / not scheduled)</option></select></label>
      <label class="f">Other spellings (for Excel paste, comma separated)<input type="text" name="aliases" value="${esc((p.aliases || []).join(', '))}" maxlength="120" placeholder="e.g. PB, Pheobe"></label>
      <label class="f">Note<input type="text" name="note" value="${esc(p.note || '')}" maxlength="200"></label></div>
      <div id="dm"></div><div class="row between">${isNew ? '<span></span>' : '<button class="btn danger" value="del" type="button" id="del">Delete</button>'}<div class="row"><button class="btn" value="cancel" formnovalidate>Cancel</button><button class="btn primary" id="ok" type="button">Save</button></div></div></form>`;
    dlg.showModal();
    const f = dlg.querySelector('form');
    dlg.querySelector('#ok').onclick = async () => {
      if (!f.reportValidity()) return;
      const main = f.main.value, others = [...f.querySelectorAll('[name=role]:checked')].map((x) => x.value).filter((x) => x !== main);
      const data = { name: f.name.value.trim(), tipName: f.tipName.value.trim(), roles: [main, ...others], employer: f.employer.value, fixedOff: [...f.querySelectorAll('[name=off]:checked')].map((x) => +x.value), status: f.status.value, lastDay: f.lastDay.value || undefined, note: f.note.value.trim(), aliases: f.aliases.value.split(',').map((x) => x.trim()).filter(Boolean), ...(f.noAllow.checked ? { noAllowance: true } : {}), ...(f.flexible.checked ? { flexible: true } : {}) };
      const id = isNew ? slug(data.name) : p.id;
      if (isNew && D.people.some((x) => x.id === id || C.lc(x.name) === C.lc(data.name))) { dlg.querySelector('#dm').innerHTML = '<div class="msg err">That name is already in the list.</div>'; return; }
      try { await save('person', id, data, isNew ? 0 : p._v); dlg.close(); toast('Saved'); vStaff(view); } catch (e) { dlg.querySelector('#dm').innerHTML = `<div class="msg err">${esc(e.message)}</div>`; }
    };
    const del = dlg.querySelector('#del'); if (del) del.onclick = async () => { if (!confirm(`Delete ${p.name}? Past plans keep their name. To stop scheduling someone, Inactive is usually better.`)) return; try { await save('person', p.id, null); dlg.close(); vStaff(view); } catch (e) { toast(e.message, 'err'); } };
  };
  document.getElementById('add').onclick = () => open(null);
  view.querySelectorAll('tr[data-id]').forEach((tr) => tr.onclick = () => open(D.people.find((p) => p.id === tr.dataset.id)));
  const imp = document.getElementById('imp');
  if (imp) imp.onclick = async () => {
    if (!confirm(`Add ${missing.length} people from the tip roster? Their skills are guessed from their roster title — check them after.`)) return;
    for (const g of D.tipRoster) for (const n of g.names) if (!inDir(n)) {
      const guess = (ROSTER_GUESS.find(([re]) => re.test(g.role)) || [null, [D.settings.roles[0].id]])[1].filter((r) => D.settings.roles.some((x) => x.id === r));
      try { await save('person', slug(n), { name: n, roles: guess.length ? guess : [D.settings.roles[0].id], employer: 'Everest', fixedOff: [], status: 'active', note: 'From tip roster: ' + g.role }, 0); } catch (e) { toast(n + ': ' + e.message, 'err'); }
    }
    vStaff(view);
  };
}

// ---------- Shifts & rules ----------
async function vShifts(view) {
  await load(bizToday(), bizToday());
  const edit = isManager(), S = D.settings, types = C.DAY_TYPES.filter((t) => t.id !== 'closed');
  view.innerHTML = `${setupBanner()}
    <div class="row between"><div><h1>Shifts &amp; rules</h1><p class="sub">Each shift says when it runs, how many tables on each kind of day, and how many people of each role it needs.</p></div>
    ${edit && isOwner() ? `<div class="row"><button class="btn primary" id="add">Add a shift</button>${D.templates.length ? '' : '<button class="btn" id="std">Add the standard shifts</button>'}</div>` : edit ? '<p class="small muted">Only the owner can add or delete a shift; you can edit the existing ones.</p>' : ''}</div>
    ${edit && isOwner() && D.templates.length ? switchCard() : ''}
    <section class="card"><div class="tbl"><table><tr><th>Shift</th><th>Time</th>${types.map((t) => `<th class="num">Tables · ${esc(t.name.split(' ')[0])}</th>`).join('')}${S.roles.map((r) => `<th class="num">${esc(r.name)}</th>`).join('')}</tr>
    ${D.templates.slice().sort((a, b) => !!a.retired - !!b.retired || ['floor', 'ops', 'dealer'].indexOf(a.team) - ['floor', 'ops', 'dealer'].indexOf(b.team) || byStart(a, b)).map((t) => `<tr ${edit ? `data-id="${esc(t.id)}" style="cursor:pointer"` : ''}><td><b>${esc(t.name)}</b> <span class="small muted mono">${esc(t.id)}</span>${t.open ? ' <span class="chip blue">code</span>' : ''}${t.team ? ` <span class="chip">${esc((C.TEAMS.find((x) => x.id === t.team) || { name: t.team }).name)}</span>` : ''}${t.role ? ` <span class="chip">as ${esc(roleName(t.role))}</span>` : ''}${t.retired ? ' <span class="chip dark">old · past days only</span>' : ''}</td><td>${esc(t.start)}–${esc(t.end)} <span class="small muted">${C.hoursOf(t.start, t.end)} h</span>${t.tbc ? ' <span class="chip amber">TBC</span>' : ''}</td>
      ${types.map((dt) => `<td class="num">${t.tablesBy && t.tablesBy[dt.id] != null ? t.tablesBy[dt.id] : '<span class="muted">—</span>'}</td>`).join('')}
      ${S.roles.map((r) => `<td class="num">${r.id === 'dealer' && !(t.need && t.need.dealer != null) ? '<span class="small muted">tables + ' + S.dealerExtra + '</span>' : (t.need && t.need[r.id]) || 0}</td>`).join('')}</tr>`).join('') || `<tr><td colspan="${2 + types.length + S.roles.length}" class="muted">No shifts yet.</td></tr>`}</table></div>
    <p class="small muted">"—" = the shift does not run on that kind of day. On a Tournament day both the day shift and the night shift run; at the overlap (18:00–21:00) add a dealer in the planner with "+ one more" when two tables are busy.</p></section>
    <section class="card"><h2>Rules</h2><form id="rf" class="form" style="margin-top:10px">
      <label class="f">Dealers per shift = tables +<input type="number" name="dealerExtra" min="0" max="5" value="${S.dealerExtra}" ${edit ? '' : 'disabled'}></label>
      <label class="f">Most days in a row<input type="number" name="maxDaysInRow" min="1" max="14" value="${S.maxDaysInRow}" ${edit ? '' : 'disabled'}></label>
      <label style="grid-column:1/-1"><input type="checkbox" name="tipSync" ${S.tipSync ? 'checked' : ''} ${edit ? '' : 'disabled'}> <b>Send saved plans and Absent marks to the cage tip schedule.</b> <span class="small muted">Leave off while testing; turn on when the plan is the real schedule.</span></label>
      <label class="f">Most hours a week<input type="number" name="maxWeekHours" min="8" max="84" value="${S.maxWeekHours}" ${edit ? '' : 'disabled'}></label>
      <fieldset style="grid-column:1/-1;border:1px solid var(--line);border-radius:10px"><legend class="small">While dealers are on, at least this many every hour</legend><div class="row">${S.roles.filter((r) => r.id !== 'dealer').map((r) => `<label class="f" style="width:150px">${esc(r.name)}<input type="number" min="0" max="10" name="hm_${esc(r.id)}" value="${(S.hourlyMin || {})[r.id] || 0}" ${edit ? '' : 'disabled'}></label>`).join('')}</div></fieldset>
      <label class="f" style="grid-column:1/-1">Roles (one per line; the first word before ":" is the code, e.g. <span class="mono">runner: Chip runner</span>)<textarea name="roles" rows="${S.roles.length + 1}" ${edit ? '' : 'disabled'}>${S.roles.map((r) => `${r.id}: ${r.name}`).join('\n')}</textarea></label>
      ${edit ? '<div><button class="btn primary" type="submit">Save rules</button></div>' : ''}</form><div id="rm"></div></section>
    <dialog id="dlg"></dialog>`;
  if (!edit) return;
  document.getElementById('rf').onsubmit = async (e) => {
    e.preventDefault(); const f = e.target;
    const roles = f.roles.value.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => { const [a, ...b] = l.split(':'); const id = slug(a).toLowerCase(); return { id, name: (b.join(':').trim() || a.trim()) }; });
    if (!roles.some((r) => r.id === 'dealer')) return document.getElementById('rm').innerHTML = '<div class="msg err">Keep a role with the code "dealer" — dealers are counted from the tables.</div>';
    try { await save('settings', 'main', { ...(D.rawSettings || {}), roles, dealerExtra: +f.dealerExtra.value, maxDaysInRow: +f.maxDaysInRow.value, maxWeekHours: +f.maxWeekHours.value, tipSync: f.tipSync.checked, hourlyMin: Object.fromEntries(S.roles.filter((r) => r.id !== 'dealer' && f['hm_' + r.id]).map((r) => [r.id, +f['hm_' + r.id].value || 0])) }, D.rawSettings ? D.rawSettings._v : 0); toast('Rules saved'); vShifts(view); } catch (er) { document.getElementById('rm').innerHTML = `<div class="msg err">${esc(er.message)}</div>`; }
  };
  const sw = document.getElementById('sw'); if (sw) sw.onclick = () => switchCodes(view, sw);
  const std = document.getElementById('std');
  if (std) std.onclick = async () => { for (const t of C.SHIFT_CODES) { const { id, ...data } = t; try { await save('template', id, data, 0); } catch (e) { toast(e.message, 'err'); } } vShifts(view); };
  const dlg = document.getElementById('dlg');
  const open = (t) => {
    const isNew = !t; t = t || { id: '', name: '', start: '18:00', end: '02:00', tablesBy: { regular: 2 }, need: { floor: 1, service: 1, reception: 1, cage: 1 } };
    dlg.innerHTML = `<form method="dialog"><h2>${isNew ? 'Add a shift' : 'Edit ' + esc(t.name)}</h2>
      <div class="form"><label class="f">Name<input type="text" name="name" value="${esc(t.name)}" required maxlength="40"></label>
      <label class="f">Starts<input type="time" name="start" value="${esc(t.start)}" required></label><label class="f">Ends<input type="time" name="end" value="${esc(t.end)}" required></label></div>
      <label><input type="checkbox" name="open" ${t.open ? 'checked' : ''}> Shift code only (like E, N, DS in the Excel schedule): no fixed headcount; coverage is checked hour by hour</label>
      <label><input type="checkbox" name="tbc" ${t.tbc ? 'checked' : ''}> Times to be confirmed</label>
      <label><input type="checkbox" name="retired" ${t.retired ? 'checked' : ''}> Old code: kept for past days, not offered in the planner</label>
      <label class="f">Team (which people see this code in the planner)<select name="team"><option value="">everyone</option>${C.TEAMS.map((x) => `<option value="${x.id}" ${t.team === x.id ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label>
      <label class="f">Everyone on this code works as<select name="role"><option value="">their main job</option>${S.roles.map((r) => `<option value="${esc(r.id)}" ${t.role === r.id ? 'selected' : ''}>${esc(r.name)}</option>`).join('')}</select></label>
      <h3>Tables (empty = does not run that day)</h3><div class="form">${types.map((dt) => `<label class="f">${esc(dt.name)}<input type="number" min="0" max="10" name="tb_${dt.id}" value="${t.tablesBy && t.tablesBy[dt.id] != null ? t.tablesBy[dt.id] : ''}"></label>`).join('')}</div>
      <h3>People needed</h3><div class="form">${S.roles.map((r) => `<label class="f">${esc(r.name)}<input type="number" min="0" max="20" name="nd_${esc(r.id)}" value="${t.need && t.need[r.id] != null ? t.need[r.id] : r.id === 'dealer' ? '' : 0}" ${r.id === 'dealer' ? `placeholder="auto: tables + ${S.dealerExtra}"` : ''}></label>`).join('')}</div>
      <div id="dm"></div><div class="row between">${isNew || !isOwner() ? '<span></span>' : '<button class="btn danger" type="button" id="del">Delete</button>'}<div class="row"><button class="btn" value="cancel" formnovalidate>Cancel</button><button class="btn primary" type="button" id="ok">Save</button></div></div></form>`;
    dlg.showModal(); const f = dlg.querySelector('form');
    dlg.querySelector('#ok').onclick = async () => {
      if (!f.reportValidity()) return;
      const tablesBy = {}, need = {};
      for (const dt of types) { const v = f['tb_' + dt.id].value; if (v !== '') tablesBy[dt.id] = +v; }
      for (const r of S.roles) { const v = f['nd_' + r.id].value; if (v !== '') need[r.id] = +v; }
      const data = { name: f.name.value.trim(), start: f.start.value, end: f.end.value, tablesBy, need, open: f.open.checked, tbc: f.tbc.checked, role: f.role.value || undefined, team: f.team.value || undefined, retired: f.retired.checked || undefined };
      if (data.open) { data.tablesBy = undefined; data.need = {}; }
      const id = isNew ? slug(data.name).toUpperCase().slice(0, 20) : t.id; // the name is the code for shift codes (E, N, DS…)
      if (isNew && D.templates.some((x) => x.id === id)) { dlg.querySelector('#dm').innerHTML = '<div class="msg err">A shift with that name exists.</div>'; return; }
      try { await save('template', id, data, isNew ? 0 : t._v); dlg.close(); vShifts(view); } catch (e) { dlg.querySelector('#dm').innerHTML = `<div class="msg err">${esc(e.message)}</div>`; }
    };
    const del = dlg.querySelector('#del'); if (del) del.onclick = async () => { if (!confirm('Delete this shift? Saved plans keep their times but lose the link to it.')) return; await save('template', t.id, null); dlg.close(); vShifts(view); };
  };
  document.getElementById('add').onclick = () => open(null);
  view.querySelectorAll('tr[data-id]').forEach((tr) => tr.onclick = () => open(D.templates.find((t) => t.id === tr.dataset.id)));
}

// Switching to the standard codes in core.js (SHIFT_CODES): what changes, then one press to do it.
function switchCard() {
  const ch = C.codeChanges(D.templates); if (!ch.set.length && !ch.retire.length) return '';
  return `<section class="card note"><h2>New shift codes from ${fmtDayY(C.SHIFT_CODES_FROM)}</h2>
    <p class="sub">Operation team: ${C.SHIFT_CODES.filter((c) => c.team === 'ops').map((c) => `<b>${c.id}</b> ${esc(c.name)} ${c.start}–${c.end}`).join(' · ')}<br>Dealers: ${C.SHIFT_CODES.filter((c) => c.team === 'dealer').map((c) => `<b>${c.id}</b> ${c.start}–${c.end}`).join(' · ')}</p>
    <ul class="small">${ch.set.filter((c) => c.old).map((c) => ch.timeChanged.has(c.id) ? `<li><b>${c.id}</b> changes from ${esc(c.old.start)}–${esc(c.old.end)} to ${c.start}–${c.end} (days saved before ${fmtDayY(C.SHIFT_CODES_FROM)} keep ${esc(c.old.start)}–${esc(c.old.end)})</li>` : `<li><b>${c.id}</b> keeps ${c.start}–${c.end}, named ${esc(c.name)}</li>`).join('')}
      ${ch.set.some((c) => !c.old) ? `<li>New: ${ch.set.filter((c) => !c.old).map((c) => `<b>${c.id}</b>`).join(', ')}</li>` : ''}
      ${ch.retire.length ? `<li>Kept for past days only, no longer in the planner: ${ch.retire.map((t) => `<b>${esc(t.id)}</b>`).join(', ')}</li>` : ''}
      ${ch.retire.some((t) => C.CODE_RENAMES[t.id]) ? `<li>Days from ${fmtDayY(C.SHIFT_CODES_FROM)} move to the new names: ${ch.retire.filter((t) => C.CODE_RENAMES[t.id]).map((t) => `<b>${esc(t.id)}</b> → <b>${C.CODE_RENAMES[t.id]}</b>`).join(', ')}</li>` : ''}
      ${ch.set.some((c) => c.team === 'floor' && !c.old) ? `<li>Days from ${fmtDayY(C.SHIFT_CODES_FROM)}: whoever works as Floor on O / E / N moves to FO / FE / FN (the Floor tip share follows the Floor code)</li>` : ''}</ul>
    <div class="row"><button class="btn primary" id="sw">Switch to the new codes</button><span class="small muted" id="swm"></span></div></section>`;
}
async function switchCodes(view, btn) {
  const ch = C.codeChanges(D.templates), msg = document.getElementById('swm'), errs = [];
  if (!confirm(`Switch to the new shift codes from ${fmtDayY(C.SHIFT_CODES_FROM)}?`)) return;
  btn.disabled = true;
  // 1. Days saved before the start day keep the old times of the codes that change.
  let kept = 0, oldDays = 0;
  if (ch.timeChanged.size) {
    for (let to = C.addDays(C.SHIFT_CODES_FROM, -1); to >= '2026-01-01'; to = C.addDays(to, -120)) {
      const from = C.addDays(to, -119); msg.textContent = `Keeping old times… ${from} to ${to}`;
      const r = await api('/staffing?' + new URLSearchParams({ from, to }));
      for (const d of r.days) { const p = C.keepTimes(d, ch.timeChanged); if (!p) continue; const v = p._v; for (const k of Object.keys(p)) if (k.startsWith('_') || k === 'id') delete p[k];
        try { await save('day', d.id, p, v); kept++; } catch (e) { errs.push(d.id + ': ' + e.message); } }
    }
  }
  if (errs.length) { btn.disabled = false; msg.textContent = ''; return toast('Stopped, nothing else changed: ' + errs.join(' · '), 'err'); }
  // 2. The new codes, then the old ones marked as past days only.
  msg.textContent = 'Saving the codes…';
  for (const c of ch.set) { const { old, id, ...data } = c; try { await save('template', id, data, old ? old._v : 0); } catch (e) { errs.push(id + ': ' + e.message); } }
  for (const t of ch.retire) { const data = { ...t, retired: true }, v = t._v; for (const k of Object.keys(data)) if (k.startsWith('_') || k === 'id') delete data[k];
    try { await save('template', t.id, data, v); } catch (e) { errs.push(t.id + ': ' + e.message); } }
  // Days from the start day that use a renamed code (DD → D19) move to the new code; other old codes need a new upload.
  if (!errs.length) {
    const rr = await api('/staffing?' + new URLSearchParams({ from: C.SHIFT_CODES_FROM, to: C.addDays(C.SHIFT_CODES_FROM, 120) }));
    for (const d of rr.days) { const p = C.renameCodes(d); if (!p) continue; const v = p._v; for (const k of Object.keys(p)) if (k.startsWith('_') || k === 'id') delete p[k];
      try { await save('day', d.id, p, v); kept++; } catch (e) { errs.push(d.id + ': ' + e.message); } }
  }
  // Days from the start day that still use an old code: they need the new schedule uploaded.
  const r = await api('/staffing?' + new URLSearchParams({ from: C.SHIFT_CODES_FROM, to: C.addDays(C.SHIFT_CODES_FROM, 60) })), retired = new Set(ch.retire.map((t) => t.id));
  oldDays = r.days.filter((d) => (d.shifts || []).some((s) => retired.has(s.tpl) && Object.values(s.assign || {}).some((l) => (l || []).length))).length;
  errs.length ? toast(errs.join(' · '), 'err') : toast(`New codes saved. ${kept} day(s) updated.${oldDays ? ` ${oldDays} day(s) from ${fmtDayY(C.SHIFT_CODES_FROM)} still use old codes: upload the new schedule (Planner → Upload Excel).` : ''}`);
  vShifts(view);
}

// ---------- Leave ----------
async function vLeave(view) {
  const t = bizToday();
  await load(C.addDays(t, -30), C.addDays(t, 60));
  const edit = isManager(), ro = readOnly();
  const list = D.leaves.slice().sort((a, b) => (a.status === 'pending' ? 0 : 1) - (b.status === 'pending' ? 0 : 1) || b.from.localeCompare(a.from));
  const chip = (s) => `<span class="chip ${s === 'approved' ? 'green' : s === 'rejected' ? 'red' : 'amber'}">${esc(s)}</span>`;
  const clashes = (l) => range(l.from, l.to).filter((d) => C.workMap(D.days[d], D.templates, D.settings).has(C.lc(l.name)));
  view.innerHTML = `<div><h1>Leave</h1><p class="sub">Ask for days off here. A manager approves; approved leave blocks the planner and auto-fill.</p></div>
    ${ro ? '' : `<section class="card"><h2>Ask for leave</h2><form id="lf" class="form" style="margin-top:10px">
      <label class="f">Who<select name="name" required>${activePeople().map((p) => `<option>${esc(p.name)}</option>`).join('')}</select></label>
      <label class="f">From<input type="date" name="from" required value="${t}"></label><label class="f">To<input type="date" name="to" required value="${t}"></label>
      <label class="f">Kind<select name="kind"><option>Day off</option><option>Vacation</option><option>Sick</option><option>Emergency</option><option>Other</option></select></label>
      <label class="f" style="grid-column:1/-1">Reason<input type="text" name="reason" maxlength="200"></label>
      <div><button class="btn primary">${edit ? 'Add (approved)' : 'Send request'}</button></div></form><div id="lm"></div></section>`}
    <section class="card"><div class="tbl"><table><tr><th>Who</th><th>Days</th><th>Kind</th><th>Reason</th><th>Status</th><th>Asked by</th><th></th></tr>
    ${list.map((l) => { const c = l.status !== 'rejected' ? clashes(l) : []; return `<tr><td><b>${esc(l.name)}</b></td><td>${fmtDay(l.from)}${l.to !== l.from ? ' → ' + fmtDay(l.to) : ''}${c.length ? `<div class="small" style="color:var(--red)">Planned to work: ${c.map(fmtDay).join(', ')}</div>` : ''}</td><td>${esc(l.kind || '')}</td><td class="small">${esc(l.reason || '')}</td>
      <td>${chip(l.status)}${l.decidedBy ? `<div class="small muted">by ${esc(l.decidedBy)}</div>` : ''}</td><td class="small">${esc(l.requestedBy || '')}</td>
      <td style="white-space:nowrap">${edit && l.status !== 'approved' ? `<button class="btn sm" data-act="approved" data-id="${esc(l.id)}">Approve</button>` : ''}${edit && l.status !== 'rejected' ? `<button class="btn sm" data-act="rejected" data-id="${esc(l.id)}">Reject</button>` : ''}${edit || (l.status === 'pending' && C.lc(l.requestedBy) === C.lc(me)) ? `<button class="btn sm danger" data-act="del" data-id="${esc(l.id)}">Remove</button>` : ''}</td></tr>`; }).join('') || '<tr><td colspan="7" class="muted">No leave in the last 30 / next 60 days.</td></tr>'}</table></div></section>`;
  const f = document.getElementById('lf');
  if (f) f.onsubmit = async (e) => {
    e.preventDefault();
    if (f.from.value > f.to.value) return document.getElementById('lm').innerHTML = '<div class="msg err">"To" is before "From".</div>';
    try { await save('leave', 'L' + Date.now().toString(36), { name: f.name.value, from: f.from.value, to: f.to.value, kind: f.kind.value, reason: f.reason.value.trim(), status: edit ? 'approved' : 'pending' }, 0); toast(edit ? 'Leave added' : 'Request sent'); vLeave(view); }
    catch (er) { document.getElementById('lm').innerHTML = `<div class="msg err">${esc(er.message)}</div>`; }
  };
  view.querySelectorAll('[data-act]').forEach((b) => b.onclick = async () => {
    const l = D.leaves.find((x) => x.id === b.dataset.id);
    try {
      if (b.dataset.act === 'del') { if (!confirm('Remove this leave?')) return; await save('leave', l.id, null); }
      else { const { id, _v, _at, _by, ...data } = l; await save('leave', l.id, { ...data, status: b.dataset.act }, _v); }
      vLeave(view);
    } catch (e) { toast(e.message, 'err'); }
  });
}

// ---------- Reports ----------
async function vReports(view) {
  const q = hashParts().q, t = bizToday();
  const from = q.get('from') || t.slice(0, 8) + '01', to = q.get('to') || t;
  if (Date.parse(to) - Date.parse(from) > 120 * 864e5 || from > to) { view.innerHTML = '<div class="msg err">Choose 120 days or fewer.</div>'; return; }
  await load(from, to);
  let st = null; try { st = await api('/staffing/stats?' + new URLSearchParams({ from, to, weeks: 6 })); } catch (e) {}
  const days = range(from, to), plans = Object.fromEntries(days.filter((d) => D.days[d]).map((d) => [d, D.days[d]]));
  const planned = days.filter((d) => plans[d]);
  const totals = C.personTotals(planned, plans, ctx()).filter((p) => p.days);
  const otMin = (d, name) => { const m = D.attend[d] && D.attend[d].marks && D.attend[d].marks[name]; const x = m && m.ot ? C.overtimeOf(plans[d], actx(D.attend[d].marks), name, m.ot.until) : null; return x ? { min: x.minutes, ok: !!m.ot.approvedBy } : null; };
  const att = (name) => { const c = { late: 0, lateMin: 0, absent: 0, ot: 0, otNo: 0 }; for (const d of planned) { const m = D.attend[d] && D.attend[d].marks && D.attend[d].marks[name]; if (m && c[m.status] != null) c[m.status]++; if (m && m.status === 'late') c.lateMin += ((C.lateOf(plans[d], ctx(), name, m.in) || { minutes: m.lateMin || 0 }).minutes); const o = otMin(d, name); if (o) { c.ot += o.min; if (!o.ok) c.otNo += o.min; } } return c; };
  const worked = (name) => Math.round(planned.reduce((a, d) => a + C.workedHours(plans[d], actx((D.attend[d] && D.attend[d].marks) || {}), name), 0) * 10) / 10;
  const dayOt = (d) => Object.keys((D.attend[d] && D.attend[d].marks) || {}).reduce((a, n) => a + ((otMin(d, n) || { min: 0 }).min), 0);
  const manHours = (d) => { let h = 0; for (const [, slots] of C.workMap(plans[d], D.templates, D.settings)) h += C.dayHours(slots); return Math.round(h * 10) / 10; };
  const short = (d) => C.checkDay(d, plans[d], ctx()).filter((x) => x.level === 'error' && /short/.test(x.text)).length;
  if (st) for (const d of days) st.tableHours[d] = Math.round(((st.tableHours[d] || 0) + C.extraHours(plans[d])) * 10) / 10; // tournament tables typed in Today
  const sumMH = planned.reduce((a, d) => a + manHours(d), 0), sumTH = st ? planned.reduce((a, d) => a + (st.tableHours[d] || 0), 0) : 0;
  const noAllow = (n) => D.people.some((x) => x.noAllowance && C.lc(x.name) === C.lc(n));
  const csv = () => { const rows = [['Name', 'Days', 'Allowance days', 'Planned hours', 'Actual hours', 'Late', 'Absent', 'Overtime (h)', 'Overtime not approved (h)', ...D.settings.roles.map((r) => r.name)], ...totals.map((p) => { const a = att(p.name); return [p.name, p.days, noAllow(p.name) ? 0 : p.days, p.hours, worked(p.name), a.late, a.absent, (a.ot / 60).toFixed(2), (a.otNo / 60).toFixed(2), ...D.settings.roles.map((r) => p.byRole[r.id] || 0)]; })]; const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([rows.map((r) => r.map((x) => `"${String(x).replace(/"/g, '""')}"`).join(',')).join('\r\n')], { type: 'text/csv' })); a.download = `Everest-staffing-${from}-${to}.csv`; a.click(); };
  const max = st ? Math.max(1, ...st.byWeekday.flat()) : 1;
  view.innerHTML = `<div class="row between"><div><h1>Reports</h1><p class="sub">From saved plans and attendance. Table hours come from PPM (tables open).</p></div>
    <form class="row noprint" id="rf"><input type="date" name="from" value="${from}"> → <input type="date" name="to" value="${to}"><button class="btn sm">Show</button><button class="btn sm" type="button" id="csv">Download CSV</button></form></div>
    <div class="grid"><div class="tile"><div class="k">Days planned</div><div class="v">${planned.length}/${days.length}</div></div>
      <div class="tile"><div class="k">Staff hours (planned)</div><div class="v">${Math.round(sumMH)}</div></div>
      <div class="tile"><div class="k">Table hours (PPM)</div><div class="v">${st ? Math.round(sumTH) : '—'}</div></div>
      <div class="tile"><div class="k">Staff hours per table hour</div><div class="v">${sumTH ? (sumMH / sumTH).toFixed(1) : '—'}</div><div class="small muted">lower = leaner</div></div></div>
    <section class="card"><h2>Per person</h2><p class="sub">Actual h = the hours set in Today (the plan where nothing was changed) plus recorded overtime; absent = 0.</p><div class="tbl"><table><tr><th>Name</th><th class="num">Days</th><th class="num">Planned h</th><th class="num">Actual h</th><th class="num">Late</th><th class="num">Absent</th><th class="num">Overtime</th><th class="num">OT not approved</th><th>Roles worked</th><th>Check</th></tr>
      ${totals.map((p) => { const a = att(p.name); return `<tr><td>${esc(p.name)}${noAllow(p.name) ? ' <span class="chip amber">No allowance</span>' : ''}</td><td class="num">${p.days}</td><td class="num">${p.hours}</td><td class="num">${worked(p.name)}</td><td class="num">${a.late ? `${a.late} (${a.lateMin} min)` : ''}</td><td class="num">${a.absent || ''}</td><td class="num">${a.ot ? hm(a.ot) : ''}</td><td class="num" style="color:var(--red)">${a.otNo ? hm(a.otNo) : ''}</td><td>${Object.entries(p.byRole).map(([r, n]) => `<span class="chip">${esc(roleName(r))} ×${n}</span>`).join('')}</td><td>${p.warn.filter((w) => /in a row/.test(w)).map((w) => `<span class="chip red">${esc(w)}</span>`).join('')}</td></tr>`; }).join('') || '<tr><td colspan="10" class="muted">No saved plans in this range.</td></tr>'}</table></div></section>
    <section class="card"><h2>Per day</h2><div class="tbl"><table><tr><th>Day</th><th>Type</th><th class="num">People</th><th class="num">Staff hours</th><th class="num">Table hours</th><th class="num">Staff h / table h</th><th class="num">Places short</th><th class="num">Overtime</th></tr>
      ${days.map((d) => { const p = plans[d], mh = p ? manHours(d) : 0, th = st ? st.tableHours[d] || 0 : 0; return `<tr><td>${fmtDay(d)}</td><td>${p ? typeChip(p.type) : '<span class="chip amber">no plan</span>'}</td><td class="num">${p ? C.workMap(p, D.templates, D.settings).size : ''}</td><td class="num">${p ? mh : ''}</td><td class="num">${st ? th : ''}</td><td class="num">${p && th ? (mh / th).toFixed(1) : ''}</td><td class="num">${p && short(d) ? `<span class="chip red">${short(d)}</span>` : ''}</td><td class="num">${p && dayOt(d) ? hm(dayOt(d)) : ''}</td></tr>`; }).join('')}</table></div></section>
    ${st ? `<section class="card"><h2>Average tables open — last 6 weeks</h2><p class="sub">Use this to set tables per shift: staff the busy hours, trim the quiet ones.</p><div class="tbl"><table class="heat"><tr><th></th>${Array.from({ length: 20 }, (_, h) => `<th>${String((h + st.startHour) % 24).padStart(2, '0')}</th>`).join('')}</tr>
      ${[1, 2, 3, 4, 5, 6, 0].map((w) => `<tr><th>${C.WD[w]} <span class="small muted">(${st.samples[w]})</span></th>${st.byWeekday[w].slice(0, 20).map((v) => `<td style="background:rgba(31,95,168,${(v / max) * 0.75});color:${v / max > 0.5 ? '#fff' : 'inherit'}">${v || ''}</td>`).join('')}</tr>`).join('')}</table></div></section>` : ''}`;
  document.getElementById('rf').onsubmit = (e) => { e.preventDefault(); location.hash = '#/reports?' + new URLSearchParams({ from: e.target.from.value, to: e.target.to.value }); };
  document.getElementById('csv').onclick = csv;
}

// Who is signed in decides what can be changed, so ask before the first screen.
(async () => { if (token) { try { const r = await api('/me'); me = r.user || ''; role = r.role || 'staff'; } catch (e) {} } render(); })();

// ---------- PDF (same tools as the cage close report: html2canvas + jsPDF, loaded on first use) ----------
async function pdfLibs() {
  for (const [ok, src] of [[() => window.html2canvas, 'https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js'], [() => window.jspdf, 'https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js']]) {
    if (ok()) continue;
    await new Promise((res, rej) => { const el = document.createElement('script'); el.src = src; el.onload = res; el.onerror = () => rej(new Error('Could not load the PDF tools. Check the connection and try again.')); document.head.appendChild(el); });
  }
}
// One A4 page from HTML (shrunk to fit the page if needed), saved as a file.
async function savePdf(html, file, landscape) {
  await pdfLibs();
  const host = document.createElement('div'), w = landscape ? 1120 : 780;
  host.style.cssText = `position:absolute;left:-12000px;top:0;width:${w}px;background:#fff;color:#111;font:12px 'IBM Plex Sans',Arial,sans-serif;padding:24px;box-sizing:border-box`;
  host.innerHTML = html; document.body.appendChild(host);
  try {
    const cv = await window.html2canvas(host, { scale: 2, backgroundColor: '#ffffff' });
    const { jsPDF } = window.jspdf, pdf = new jsPDF({ unit: 'pt', format: 'a4', orientation: landscape ? 'landscape' : 'portrait' });
    const W = pdf.internal.pageSize.getWidth(), H = pdf.internal.pageSize.getHeight(), k = W / host.offsetWidth, h = host.scrollHeight * k, f = Math.min(1, H / h);
    pdf.addImage(cv.toDataURL('image/jpeg', 0.92), 'JPEG', (W - W * f) / 2, 0, W * f, h * f);
    pdf.save(file);
  } finally { host.remove(); }
}
const pdfCss = `<style>.pp h1{font-size:20px;margin:0 0 2px}.pp .sub{color:#555;margin:0 0 12px}.pp table{border-collapse:collapse;width:100%}.pp th,.pp td{border:1px solid #C9D1DC;padding:4px 6px;text-align:center}.pp th{background:#EEF2F6}.pp td.l,.pp th.l{text-align:left}.pp tr.g td{background:#F4F6F9;text-align:left;font-weight:700;color:#555}.pp .lg{margin-top:12px;display:flex;flex-wrap:wrap;gap:6px 14px;font-size:11px}.pp .lg span b{display:inline-block;min-width:30px;padding:1px 4px;border-radius:3px;text-align:center}.pp .foot{margin-top:10px;font-size:10px;color:#777}</style>`;
const pdfFill = (c) => (C.CODE_FILL && C.CODE_FILL[c]) || codeBg(c);
const pdfLegend = (ids) => { const t = D.templates.filter((x) => ids.has(x.id)).sort((a, b) => (C.toMin(a.start) - 600 + 1440) % 1440 - (C.toMin(b.start) - 600 + 1440) % 1440); return t.length ? `<div class="lg">${t.map((x) => `<span><b style="background:${pdfFill(x.id)}">${esc(x.id)}</b> ${esc(x.start)}–${esc(x.end)} ${esc(x.open ? x.name : '')}</span>`).join('')}</div>` : ''; };
// Short hours for a cell: 15:00–23:00 → 15-23, 18:30–02:30 → 18:30-2:30.
const shortT = (t) => { const h = +String(t).slice(0, 2), m = String(t).slice(3, 5); return m === '00' ? String(h) : `${h}:${m}`; };
const roleRank = (r) => { const i = D.settings.roles.findIndex((x) => x.id === r); return i < 0 ? 99 : i; };

// The day's schedule: who works, when, as what; who is off.
async function dayPdf(day) {
  const r = await api('/staffing?' + new URLSearchParams({ from: day, to: day })), plan = r.days.find((x) => x.id === day) || { type: 'regular', shifts: [] };
  const rows = [];
  for (const s of plan.shifts || []) { const i = C.shiftInfo(s, r.templates, r.settings, plan.type); for (const [role, l] of Object.entries(s.assign || {})) for (const n of l || []) rows.push({ n, role, code: s.tpl, start: i.start, end: i.end }); }
  rows.sort((a, b) => (C.toMin(a.start) - 600 + 1440) % 1440 - (C.toMin(b.start) - 600 + 1440) % 1440 || roleRank(a.role) - roleRank(b.role) || a.n.localeCompare(b.n));
  const on = new Set(rows.map((x) => C.lc(x.n))), off = r.people.filter((p) => C.staffOn(p, day) && !on.has(C.lc(p.name))).map((p) => p.name).sort();
  const leave = (r.leaves || []).filter((l) => l.status === 'approved' && l.from <= day && l.to >= day).map((l) => l.name);
  const type = (C.DAY_TYPES.find((t) => t.id === plan.type) || { name: plan.type }).name;
  // Bars like Today's chart: one row per person, an hour grid from the first start to the last end.
  const rel = (t) => (C.toMin(t) - 600 + 1440) % 1440, span = (x) => { const a = rel(x.start); let b = rel(x.end); if (b <= a) b += 1440; return [a, b]; };
  const h0 = rows.length ? Math.floor(Math.min(...rows.map((x) => span(x)[0])) / 60) : 2, h1 = rows.length ? Math.ceil(Math.max(...rows.map((x) => span(x)[1])) / 60) : 18;
  const hrs = []; for (let h = h0; h <= h1; h++) hrs.push(h);
  const pct = (m) => ((m / 60 - h0) / (h1 - h0)) * 100, lab = (h) => String((h + 10) % 24).padStart(2, '0');
  const grid = hrs.map((h) => `<div style="position:absolute;left:${pct(h * 60)}%;top:0;bottom:0;border-left:1px solid #E1E6EC"></div>`).join('');
  let lastRole = null;
  const axis = `<div style="display:flex"><div style="width:190px"></div><div style="position:relative;flex:1;height:16px">${hrs.map((h) => `<div style="position:absolute;left:${pct(h * 60)}%;transform:translateX(-50%);font-size:10px;color:#666">${lab(h)}</div>`).join('')}</div></div>`;
  const html = `${pdfCss}<div class="pp"><h1>Everest staff schedule · ${esc(fmtDayY(day))}</h1><p class="sub">${esc(type)} · business day ${day} (10:00 to 10:00) · ${rows.length} on duty</p>
    ${plan.type === 'closed' ? '<p><b>Closed. Nobody is scheduled.</b></p>' : `${axis}${(() => { rows.sort((a, b) => roleRank(a.role) - roleRank(b.role) || span(a)[0] - span(b)[0] || a.n.localeCompare(b.n)); lastRole = null; return rows.map((x) => { const [a, b] = span(x), g = x.role !== lastRole ? `<div style="margin-top:8px;font-weight:700;color:#555;font-size:11px">${esc(roleName(x.role))}</div>` : ''; lastRole = x.role; return g + `<div style="display:flex;align-items:center;height:26px"><div style="width:190px;font-weight:600">${esc(x.n)}</div><div style="position:relative;flex:1;height:22px">${grid}<div style="position:absolute;left:${pct(a)}%;width:${pct(b) - pct(a)}%;top:2px;bottom:2px;background:${pdfFill(x.code)};border:1px solid rgba(0,0,0,.15);border-radius:4px;display:flex;align-items:center;justify-content:center;font-size:11px;white-space:nowrap;overflow:hidden"><b>${esc(x.code)}</b>&nbsp;${esc(x.start)}–${esc(x.end)}</div></div></div>`; }).join(''); })()}${axis}`}
    <p style="margin-top:12px"><b>Off:</b> ${off.map(esc).join(', ') || '—'}${leave.length ? `<br><b>On leave:</b> ${leave.map(esc).join(', ')}` : ''}</p>
    ${pdfLegend(new Set(rows.map((x) => x.code)))}<div class="foot">Printed ${esc(new Date().toLocaleString('en-PH', { timeZone: 'Asia/Manila' }))} · Everest Poker Room staffing</div></div>`;
  await savePdf(html, `Everest schedule ${day}.pdf`, false);
}

// Half a month: 1st–15th or 16th–end, one row per person, one column per day.
function halfMonthDialog(mon) {
  const base = mon.slice(0, 8), next = C.addDays(mon, 6).slice(0, 8), opts = [];
  for (const m of [...new Set([base, next])]) { const end = new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7), 0)).getUTCDate(); opts.push([m + '01', m + '15'], [m + '16', m + String(end).padStart(2, '0')]); }
  const pick = opts.find(([a, b]) => mon >= a && mon <= b) || opts[0];
  const dlg = document.getElementById('dlg');
  dlg.innerHTML = `<form method="dialog"><h2>Half-month schedule PDF</h2><p class="sub">Everyone on the staff list, one column per day, with the codes and their hours. A4 landscape.</p>
    <label class="f">Period<select name="per">${opts.map(([a, b]) => `<option value="${a}|${b}" ${a === pick[0] ? 'selected' : ''}>${fmtDayY(a)} – ${fmtDayY(b)}</option>`).join('')}</select></label><div id="hm"></div>
    <div class="row between"><button class="btn" value="cancel" formnovalidate>Cancel</button><button class="btn primary" type="button" id="hok">Download PDF</button></div></form>`;
  dlg.showModal();
  dlg.querySelector('#hok').onclick = async (e) => { const [a, b] = dlg.querySelector('[name=per]').value.split('|'); e.target.disabled = true; dlg.querySelector('#hm').innerHTML = '<p class="small muted">Making the PDF…</p>';
    try { await halfPdf(a, b); dlg.close(); } catch (er) { e.target.disabled = false; dlg.querySelector('#hm').innerHTML = `<div class="msg err">${esc(er.message)}</div>`; } };
}
async function halfPdf(from, to) {
  const r = await api('/staffing?' + new URLSearchParams({ from, to })), plans = Object.fromEntries(r.days.map((x) => [x.id, x])), days = range(from, to);
  const people = r.people.filter((p) => C.staffOn(p, from) || days.some((d) => plans[d] && C.personCode(plans[d], p.name))).sort((a, b) => roleRank((a.roles || [])[0]) - roleRank((b.roles || [])[0]) || a.name.localeCompare(b.name));
  const used = new Set(); let last = null;
  const body = people.map((p) => { const role = (p.roles || [])[0], g = role !== last ? `<tr class="g"><td colspan="${days.length + 2}">${esc(roleName(role))}</td></tr>` : ''; last = role; let n = 0;
    return g + `<tr><td class="l"><b>${esc(p.name)}</b></td>${days.map((d) => { const pl = plans[d]; if (pl && pl.type === 'closed') return '<td style="background:#E4E7EB;color:#777">—</td>'; const c = pl ? C.personCode(pl, p.name) : ''; if (c) { used.add(c); n++; } const t = c ? (pl.shifts || []).find((x) => x.tpl === c && Object.values(x.assign || {}).some((l) => (l || []).includes(p.name))) : null, i = t ? C.shiftInfo(t, r.templates, r.settings, pl.type) : null; return `<td style="background:${c ? pdfFill(c) : '#fff'};line-height:1.15">${c ? `<b>${esc(c)}</b>${i && i.start ? `<div style="font-size:9px;color:#333;white-space:nowrap">${esc(shortT(i.start))}-${esc(shortT(i.end))}</div>` : ''}` : '<span style="color:#999">OFF</span>'}</td>`; }).join('')}<td><b>${n}</b></td></tr>`; }).join('');
  const head = days.map((d) => { const pl = plans[d], t = pl && pl.type !== 'regular' ? `<div style="font-size:9px;font-weight:500">${pl.type === 'closed' ? 'Closed' : esc((C.DAY_TYPES.find((x) => x.id === pl.type) || { name: pl.type }).name.split(' ')[0])}</div>` : ''; return `<th style="${pl && pl.type === 'tournament' ? 'background:#F9D7D3' : ''}">${C.WD[C.weekday(d)]}<br>${+d.slice(5, 7)}/${+d.slice(8)}${t}</th>`; }).join('');
  const count = days.map((d) => `<td><b>${plans[d] && plans[d].type !== 'closed' ? C.workMap(plans[d], r.templates, r.settings).size : 0}</b></td>`).join('');
  const html = `${pdfCss}<div class="pp"><h1>Everest staff schedule · ${esc(fmtDayY(from))} – ${esc(fmtDayY(to))}</h1><p class="sub">${people.length} staff · business days run 10:00 to 10:00${days.some((d) => !plans[d]) ? ' · days with no saved plan show as OFF' : ''}</p>
    <table><tr><th class="l">Name</th>${head}<th>Days</th></tr>${body}<tr><td class="l"><b>Head count</b></td>${count}<td></td></tr></table>
    ${pdfLegend(used)}<div class="foot">Printed ${esc(new Date().toLocaleString('en-PH', { timeZone: 'Asia/Manila' }))} · Everest Poker Room staffing</div></div>`;
  await savePdf(html, `Everest schedule ${from} to ${to}.pdf`, true);
}
