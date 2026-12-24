// Everest Tournament Director: lobby, clock, cage registration (member cards), tables (seats, eliminations, balancing),
// players, payouts, settings, series leaderboard and member results. Talks to the Everest API (/tournament…).
import * as C from './core.js';
import { readWorkbook } from './xlsx.js';

const API = (window.EVEREST_API_URL || 'https://everest-waiting-api.drumsjw47.workers.dev').replace(/\/$/, '');
const KEY = 'tourney-token';
// Inside the Cage page (Cage → Tournament tab): only buy-ins, prizes and bounties, no header.
const EMBED = new URLSearchParams(location.search).get('embed') === 'cage';
const S = {
  token: sessionStorage.getItem(KEY) || sessionStorage.getItem('cage-token') || sessionStorage.getItem('ppm-session') || '',
  user: '', role: '', route: { page: 'lobby' }, list: null, data: null, tid: null, skew: 0, loading: false,
  sel: null, selErr: '', method: 'cash', ticket: null, guest: '', search: [], tile: null, multi: false, picked: [], moveTo: null, plan: null,
  promo: '', pprice: '', preason: '', pappr: '', tserial: '', tcheck: null, tserial2: '', trest: 'cash', mtk: { k: '', list: [] }, payCard: null, payAmt: null, payNote: '', payAppr: '', selTable: '', drag: null,
  draft: null, payEdit: null, deal: null, voidId: null, payFor: null, lb: null, lbSeries: null, sum: null, sumErr: '', sumTab: 'week', member: null, seriesEdit: null, filter: 'active', q: '',
};
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const now = () => Date.now() + S.skew;
const readOnly = () => S.role === 'senior' || S.role === 'dealer';
const isManager = () => S.role === 'admin' || S.role === 'master';
// Supervisors named in the Cage settings approve too (from their own login).
const canApprove = () => isManager() || (!readOnly() && ((S.data && S.data.approvers) || []).some((n) => n.toLowerCase() === String(S.user || '').trim().toLowerCase()));
const plural = (w) => (/y$/i.test(w) ? w.slice(0, -1) + 'ies' : w + 's');
const baseNick = (e) => e.nick || String(e.name || '').split(' ')[0] || 'Player';
// 'Jonie (2nd Entry)' for a re-entry, so two bullets of one player never get mixed up.
let enoFor = null, enoMap = new Map();
const nick = (e) => { if (S.data && enoFor !== S.data.entries) { enoFor = S.data.entries; enoMap = C.entryNumbers(S.data.entries); } return baseNick(e) + C.entryTag(enoMap.get(e.id) || 1); };
const tm = (sec) => new Date(sec * 1000).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

/* ---------------- API ---------------- */
async function api(path, method = 'GET', body) {
  const res = await fetch(API + path, { method, headers: { 'Content-Type': 'application/json', ...(S.token ? { Authorization: 'Bearer ' + S.token } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const d = await res.json().catch(() => ({}));
  if (res.status === 401) { S.token = ''; sessionStorage.removeItem(KEY); render(); throw new Error('Please sign in again.'); }
  if (!res.ok) throw new Error(d.error || 'Error ' + res.status);
  return d;
}
function toast(text, bad) {
  const el = document.createElement('div'); if (bad) el.className = 'bad'; el.textContent = text; $('toast').appendChild(el);
  setTimeout(() => el.remove(), bad ? 7000 : 3500);
}
// A tournament action: POST, then reload the tournament.
async function act(sub, body, ok) {
  if (readOnly()) { toast('This account is read only.', true); return null; }
  try { const r = await api(`/tournament/${S.tid}/${sub}`, 'POST', body || {}); if (ok) toast(typeof ok === 'function' ? ok(r) : ok); await loadT(); return r; }
  catch (e) { toast(e.message, true); await loadT().catch(() => {}); return null; }
}
async function loadT() {
  if (!S.tid) return;
  const id = S.tid, t0 = Date.now(); const d = await api('/tournament/' + id);
  if (id !== S.tid) return; // another tournament was opened while this one was loading: never show (or save) it there
  S.skew = d.serverNow - Math.round((t0 + Date.now()) / 2);
  S.data = d; safeRender();
}
// The lobby summary is drawn into its own box, so a refresh or week / month switch never clears the New tournament form.
async function loadSum() {
  try { S.sum = await api('/tournament/summary'); S.sumErr = ''; } catch (e) { S.sumErr = e.message; }
  drawSum();
}
function drawSum() { const el = $('sumbox'); if (el) el.innerHTML = sumBox(); }
async function loadList() { S.list = await api('/tournament'); safeRender(); }

/* ---------------- routing ---------------- */
// #/ lobby · #/t/<id>/<view> · #/leaderboard · #/member
function parseRoute() {
  const h = location.hash.replace(/^#\/?/, '').split('/');
  if (h[0] === 't' && /^\d+$/.test(h[1] || '')) return { page: 't', id: Number(h[1]), view: h[2] || 'clock' };
  if (h[0] === 'leaderboard') return { page: 'leaderboard', id: Number(h[1]) || null };
  if (h[0] === 'member') return { page: 'member', no: decodeURIComponent(h[1] || '') };
  if (h[0] === 'paper') return { page: 'paper' };
  return { page: 'lobby' };
}
window.addEventListener('hashchange', route);
window.addEventListener('beforeunload', (e) => { if (isDirty()) { e.preventDefault(); e.returnValue = ''; } });
// The Cage only offers tournaments it can sell into: running ones, and today's that have not started yet (earliest start first).
const cageList = () => (S.list ? S.list.tournaments : []).filter((t) => t.status === 'running' || (t.status === 'setup' && t.day === S.list.today))
  .sort((a, b) => (a.status === 'running' ? 0 : 1) - (b.status === 'running' ? 0 : 1) || (a.start || '99').localeCompare(b.start || '99') || a.id - b.id);
async function embedRoute() {
  await loadList().catch(() => {});
  const live = cageList();
  let id = Number(localStorage.getItem('cage-tourney')) || 0;
  if (!live.some((t) => t.id === id)) id = live[0] ? live[0].id : 0;
  S.route = { page: 't', id, view: 'cage' };
  if (!id) { S.tid = null; S.data = null; render(); return; }
  if (S.tid !== id) { S.tid = id; S.data = null; S.sel = null; S.ticket = null; S.refunds = null; S.startShort = false; }
  render(); loadT().catch((e) => toast(e.message, true));
}
let lastHash = location.hash;
async function route() {
  if (EMBED) return embedRoute();
  const next = parseRoute();
  if (S.route.view === 'settings' && isDirty() && !(next.page === 't' && next.view === 'settings' && next.id === S.tid)) {
    if (!confirm('You have unsaved settings. Leave without saving?')) { history.replaceState(null, '', lastHash || '#/'); return; }
  }
  lastHash = location.hash;
  S.route = parseRoute(); S.tile = null; S.plan = null; S.moveTo = null; S.picked = []; S.multi = false; S.payEdit = null; S.deal = null; S.voidId = null; S.payFor = null;
  if (S.route.page === 't') {
    if (S.tid !== S.route.id) { S.tid = S.route.id; S.data = null; S.draft = null; S.sel = null; S.ticket = null; S.refunds = null; S.startShort = false; }
    if (S.route.view !== 'settings') { S.draft = null; S.importNote = ''; }
    render(); loadT().catch((e) => toast(e.message, true));
  } else {
    S.tid = null; S.data = null; render();
    if (S.route.page === 'paper' && !S.paper) S.paper = paperBlank();
    if (S.route.page === 'lobby' || S.route.page === 'paper' || !S.list) loadList().catch((e) => toast(e.message, true));
    if (S.route.page === 'lobby') loadSum();
    if (S.route.page === 'leaderboard' && S.route.id) loadLb(S.route.id);
    if (S.route.page === 'member' && S.route.no) loadMember(S.route.no);
  }
}

/* ---------------- rendering ---------------- */
// Polling must not wipe what someone is typing.
function safeRender() {
  const a = document.activeElement;
  if (a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) && a.closest('#root') && a.type !== 'checkbox') {
    // An empty box that only has the focus (e.g. the member search waiting for a card) does not stop the refresh.
    if (a.id && a.tagName === 'INPUT' && !a.value) { const id = a.id; render(); const n = $(id); if (n) n.focus(); return; }
    tick(); return;
  }
  render();
}
function render() {
  const root = $('root');
  if (!S.token) { root.innerHTML = loginView(); bindLogin(); return; }
  const r = S.route, d = S.data;
  const tabs = [['clock', 'Clock'], ['cage', 'Cage · Register'], ['tables', 'Tables'], ['players', 'Players'], ['payouts', 'Payouts'], ['settings', 'Settings'], ['report', 'Report'], ['log', 'Log']];
  const st = d && d.tourney.status;
  if (EMBED) {
    const live = cageList();
    root.innerHTML = `<div class="row" style="padding:10px 18px;border-bottom:1px solid var(--line);background:#0d1b2e"><b class="cond" style="font-size:20px;color:var(--gold)">TOURNAMENT</b>
      ${live.length ? `<select id="embedt" style="width:auto;min-width:260px">${live.map((t) => `<option value="${t.id}" ${t.id === S.tid ? 'selected' : ''}>${t.test ? 'TEST · ' : ''}${t.start ? esc(t.start) + ' · ' : ''}${esc(t.name)}${t.status === 'running' ? ' · running' : ''}</option>`).join('')}</select>` : ''}
      ${d ? statusPill(st) : ''}<span class="sub">Buy-in · Rebuy · Add-on · Prizes · Bounties — tap the member card</span>
      <a href="/tournament/${S.tid ? '#/t/' + S.tid + '/clock' : ''}" target="_blank" rel="noopener" style="margin-left:auto"><button>Tournament Director ↗</button></a></div>
      ${d ? approvalBanner() : ''}${d && d.config.test ? testBanner() : ''}<main id="view">${!S.tid ? '<div class="note warn">No tournament today. Only today\'s tournaments (and ones already running) show here — create one in the Tournament Director (button above).</div>' : !d ? '<div class="sub">Loading…</div>' : cageView()}</main>`;
    tick(); return;
  }
  root.innerHTML = `<header class="top"><a href="#/" class="brand" style="text-decoration:none">EVEREST<small>TOURNAMENT DIRECTOR</small></a>
    ${r.page === 't' && d ? `<span class="tname">${esc(d.tourney.name)}</span>${d.config.test ? '<span class="pill" style="background:#E8A317;color:#1a1200">TEST</span>' : ''}${statusPill(st)}<span class="sub">${esc(d.tourney.day)}</span>
      <a href="./display/?t=${d.tourney.id}" target="_blank" rel="noopener"><button>Open TV ↗</button></a><a href="./display/?t=${d.tourney.id}&view=tables" target="_blank" rel="noopener"><button>Seats TV ↗</button></a><a href="./floor/?t=${d.tourney.id}" target="_blank" rel="noopener"><button>Floor phone ↗</button></a>` : ''}
    <span class="who">${r.page !== 'lobby' ? '<a href="#/">All tournaments</a> ·' : ''} <a href="#/leaderboard">Leaderboard</a> · <a href="#/member">Player results</a> · <a href="../cage/">Cage</a> · <b>${esc(S.user)}</b>${readOnly() ? ' <span class="pill">read only</span>' : ''} <button class="link" data-act="logout">Sign out</button></span></header>
    ${r.page === 't' ? `<nav class="tabs">${tabs.map(([k, l]) => `<a href="#/t/${S.tid}/${k}" class="${r.view === k ? 'on' : ''}">${l}</a>`).join('')}</nav>` : ''}
    ${r.page === 't' && d ? approvalBanner() : ''}${r.page === 't' && d && d.config.test ? testBanner() : r.page === 't' && d && !readOnly() ? `<div style="text-align:right;padding:4px 18px 0"><button class="link" data-act="test-copy">🧪 Make a TEST copy of this tournament (practice)</button></div>` : ''}
    <main id="view">${body()}</main>`;
  tick();
}
// Practice tournament: the same screens, but nothing reaches the Cage books, leaderboards or player results.
// Supervisors (admin / master) see the open requests and approve them from their own login.
function approvalBanner() {
  const d = S.data; if (!d || !canApprove()) return '';
  const P = (d.requests || []).filter((r) => r.status === 'pending');
  if (!P.length) return '';
  return `<div style="margin:10px 18px 0;padding:10px 14px;border:1px solid #E8A317;background:rgba(232,163,23,.12);border-radius:10px"><b style="color:#F2C14E">Approval needed · ${P.length}</b>
    ${P.map((r) => { const e = d.entries.find((x) => x.id === r.entry_id) || {}; return `<div class="row" style="margin-top:6px"><span>Pay <b>${esc(nick(e))}</b> #${esc(e.member_no || '')} · ${C.ordinal(e.place || 0)} · <b>${C.peso(r.amount)}</b> ${esc(r.method)} <b>without the member card</b> — ${esc(r.reason)} <span class="sub">· asked by ${esc(r.requested_by)} ${tm(r.requested_at)}</span></span><button class="go" data-act="decide" data-k="yes" data-id="${r.id}">Approve</button><button data-act="decide" data-k="no" data-id="${r.id}">Reject</button></div>`; }).join('')}</div>`;
}
const testBanner = () => `<div style="margin:10px 18px 0;padding:10px 14px;border:1px solid #E8A317;background:rgba(232,163,23,.16);border-radius:10px"><b style="color:#F2C14E">TEST TOURNAMENT · practice 測試用</b> <span class="sub">Same screens as a real tournament. Buy-ins and prizes are not written to the Cage books, and results do not count for the leaderboard or player results. Use real member cards freely.</span></div>`;
const statusPill = (s) => `<span class="pill ${{ running: 'run', setup: 'setup', finished: 'fin', cancelled: 'can' }[s] || ''}">${esc({ running: 'Running', setup: 'Not started', finished: 'Finished', cancelled: 'Cancelled' }[s] || s)}</span>`;
function body() {
  const r = S.route;
  if (r.page === 'lobby') return lobbyView();
  if (r.page === 'leaderboard') return lbView();
  if (r.page === 'member') return memberView();
  if (r.page === 'paper') return paperView();
  if (!S.data) return '<div class="sub">Loading…</div>';
  return ({ clock: clockView, cage: cageView, tables: tablesView, players: playersView, payouts: payoutsView, settings: settingsView, report: reportView, log: logView }[r.view] || clockView)();
}

/* ---------------- login ---------------- */
function loginView() {
  return `<div class="login"><div class="brand cond" style="font-size:30px;color:var(--gold);letter-spacing:.12em">EVEREST</div><div class="sub" style="letter-spacing:.3em">TOURNAMENT DIRECTOR</div>
  <form id="lf" class="card" style="margin-top:18px"><label>Username</label><input id="un" autocomplete="username"><label>Password</label><input id="pw" type="password" autocomplete="current-password">
  <div id="lerr" style="color:#f2a9a9;margin-top:8px"></div><button class="pri" style="width:100%;margin-top:12px">Sign in</button><div class="sub" style="margin-top:8px">Same staff account as Admin and the Cage.</div></form></div>`;
}
function bindLogin() {
  $('lf').onsubmit = async (e) => {
    e.preventDefault(); $('lerr').textContent = '';
    try {
      const res = await fetch(API + '/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: $('un').value.trim(), password: $('pw').value }) });
      const d = await res.json(); if (!res.ok) throw new Error(d.error || 'Sign-in failed');
      S.token = d.token; sessionStorage.setItem(KEY, d.token); await start();
    } catch (err) { $('lerr').textContent = err.message; }
  };
}

/* ---------------- lobby ---------------- */
function lobbyView() {
  const L = S.list;
  if (!L) return '<div class="sub">Loading…</div>';
  const series = new Map(L.series.map((s) => [s.id, s]));
  return `<div class="split"><div>
    <h2>Tournaments</h2>
    <div class="card" style="padding:0"><table><tr><th>Day</th><th>Tournament</th><th>Status</th><th class="r">Entries</th><th class="r">Left</th><th class="r">Prize pool</th><th></th></tr>
    ${L.tournaments.map((t) => `<tr class="${t.status === 'cancelled' ? 'dim' : ''}"><td class="num">${esc(t.day)}</td><td><a href="#/t/${t.id}/clock"><b>${esc(t.name)}</b></a>${t.series_id && series.get(t.series_id) ? `<div class="sub">${esc(series.get(t.series_id).name)}</div>` : ''}</td><td>${t.test ? '<span class="pill" style="background:#E8A317;color:#1a1200">TEST</span> ' : ''}${t.status === 'setup' && t.day < L.today ? '<span class="pill out">Past · never started</span>' : statusPill(t.status)}${t.start && t.status === 'setup' ? ` <span class="sub">${esc(t.start)}</span>` : ''}</td>
      <td class="r num">${t.entries}</td><td class="r num">${t.status === 'finished' ? '—' : t.remaining}</td><td class="r num">${C.peso(t.pool)}</td><td class="r"><a href="#/t/${t.id}/clock"><button>Open</button></a></td></tr>`).join('') || '<tr><td colspan="7" class="sub">No tournaments yet.</td></tr>'}
    </table></div></div>
    <div><div id="sumbox">${sumBox()}</div>
      <h2>New tournament</h2><form class="card" id="newf">
      <label>Name</label><input name="name" required placeholder="e.g. 10,000 Daily Freeroll">
      <div class="f2"><div><label>Day</label><input name="day" type="date" value="${esc(L.today)}"></div>
      <div><label>Series (leaderboard)</label><select name="series_id"><option value="">— none —</option>${L.series.filter((s) => s.active).map((s) => `<option value="${s.id}">${esc(s.name)}</option>`).join('')}</select></div></div>
      <label>Copy the settings of</label><select name="copy_from"><option value="">— Everest default structure —</option><optgroup label="Templates">${C.STRUCTURE_TEMPLATES.map((t) => `<option value="tpl:${t.id}">${esc(t.name)}</option>`).join('')}</optgroup><optgroup label="Copy a tournament">${L.tournaments.filter((t) => t.status !== 'cancelled').slice(0, 40).map((t) => `<option value="${t.id}">${esc(t.day)} · ${esc(t.name)}</option>`).join('')}</optgroup></select>
      <div class="sub" style="margin-top:6px">Buy-in, structure, tables and ITM template are copied. Players and money are not.</div>
      <label>…or settings from Excel (<a href="./everest-tournament-template.xlsx" download>template</a>)</label><input type="file" id="newxlsx" accept=".xlsx,.csv">
      <label class="chk" style="margin-top:10px"><input type="checkbox" name="test"> <b style="color:#F2C14E">TEST tournament</b> <span class="sub">— practice: same screens, nothing goes to the Cage books, leaderboard or player results</span></label>
      <button class="pri" style="margin-top:12px" ${readOnly() ? 'disabled' : ''}>Create</button></form>
      ${isManager() ? '<div class="card" style="margin-top:14px"><b>Ran it on paper?</b><div class="sub" style="margin:4px 0 8px">Type in the paper sheet afterwards (players, rebuys, add-ons, places, prizes). Goes into member results and reports, not into the cage books.</div><a href="#/paper"><button>Type in a paper sheet</button></a></div>' : ''}
      ${seriesBox(L.series)}
    </div></div>`;
}
// This week / this month: guarantees, overlay (what the room added), players.
function sumBox() {
  const k = S.sumTab, x = S.sum && S.sum[k];
  const dm = (d) => new Date(d + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  const wd = (d) => new Date(d + 'T00:00:00Z').toLocaleDateString('en-GB', { weekday: 'short', timeZone: 'UTC' });
  const head = `<div class="row" style="justify-content:space-between;margin-bottom:10px"><h2 style="margin:0">Summary${x ? ` <span class="sub" style="text-transform:none;letter-spacing:0;font-weight:400">${dm(x.from)} – ${dm(x.to)}</span>` : ''}</h2>
    <div class="seg"><button type="button" data-act="sum-tab" data-k="week" class="${k === 'week' ? 'on' : ''}">This week</button><button type="button" data-act="sum-tab" data-k="month" class="${k === 'month' ? 'on' : ''}">This month</button></div></div>`;
  if (!x) return head + `<div class="card sub">${S.sumErr ? 'Could not load the summary: ' + esc(S.sumErr) : 'Loading…'}</div>`;
  const t = x.totals, n = (v, w) => `${C.fmt(v)} ${v === 1 ? w : w + 's'}`;
  const tile = (label, val, sub, color) => `<div class="stat"><span>${label}</span><b${color ? ` style="color:${color}"` : ''}>${val}</b><div class="sub">${sub}</div></div>`;
  const row = (r) => {
    const up = r.status === 'setup';
    const res = up ? `<span class="sub">${esc(r.start || 'Upcoming')}</span>` : r.status === 'running' ? (r.short ? `<span style="color:#f3d48a">${C.peso(r.short)} short</span>` : 'Running')
      : r.overlay ? `<b style="color:#f2a9a9">−${C.peso(r.overlay)}</b>` : r.guarantee ? '<span style="color:#9fe3bd">Covered</span>' : '—';
    return `<tr><td class="num">${wd(r.day)} ${dm(r.day)}</td><td><a href="#/t/${r.id}/clock"><b>${esc(r.name)}</b></a></td><td class="r num">${r.guarantee ? C.peso(r.guarantee) : '—'}</td>
      <td class="r num">${up ? '—' : `${r.players}<div class="sub">${r.entries} ${r.entries === 1 ? 'entry' : 'entries'}</div>`}</td><td class="r num">${res}</td></tr>`;
  };
  return head + `<div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px">
      ${tile('Guaranteed', C.peso(t.guarantee), `${n(t.played, 'tournament')} played${t.upcoming ? ` · ${t.upcoming} to come (${C.peso(t.upcomingGuarantee)})` : ''}`)}
      ${tile('Overlay', t.overlay ? '−' + C.peso(t.overlay) : C.peso(0), t.overlay ? `Added by the room in ${t.overlayCount} of ${t.finished} finished` : 'No top-up needed', t.overlay ? '#f2a9a9' : '#9fe3bd')}
      ${tile('Players', C.fmt(t.uniquePlayers), 'Different people')}
      ${tile('Entries', C.fmt(t.entries), `${n(t.buyins, 'buy-in')} · ${C.fmt(t.rebuys)} ${t.rebuys === 1 ? 're-entry' : 're-entries'} · ${n(t.addons, 'add-on')}`)}
      ${tile('Prize pool', C.peso(t.pool), 'Tournaments played', 'var(--gold)')}
      ${isManager() && t.earnings != null ? tile('Net result', (t.earnings < 0 ? '−' : '') + C.peso(Math.abs(t.earnings)), '70% fee + service − overlay − discounts', t.earnings < 0 ? '#f2a9a9' : '#9fe3bd') : ''}
    </div>
    <div class="card" style="padding:0;margin-top:10px;max-height:340px;overflow:auto"><table><tr><th>Day</th><th>Tournament</th><th class="r">GTD</th><th class="r">Players</th><th class="r">Overlay</th></tr>
      ${x.tournaments.map(row).join('') || `<tr><td colspan="5" class="sub">No tournaments ${k === 'week' ? 'this week' : 'this month'}.</td></tr>`}</table></div>`;
}
function seriesBox(list) {
  const e = S.seriesEdit;
  return `<h2>Series &amp; leaderboards</h2><div class="card">
    ${list.map((s) => `<div class="row" style="justify-content:space-between;padding:6px 0;border-bottom:1px solid var(--line)"><span><b>${esc(s.name)}</b> <span class="sub">${esc(s.from_day || '…')} → ${esc(s.to_day || '…')}${s.active ? '' : ' · closed'}</span></span>
      <span><a href="#/leaderboard/${s.id}"><button>Leaderboard</button></a> ${isManager() ? `<button data-act="series-edit" data-id="${s.id}">Edit</button>` : ''}</span></div>`).join('') || '<div class="sub">No series yet. A series groups tournaments (e.g. a quarter) and ranks players by points.</div>'}
    ${isManager() ? (e ? seriesForm(e) : '<button data-act="series-new" style="margin-top:10px">+ New series</button>') : ''}</div>`;
}
function seriesForm(e) {
  const p = e.points || { type: 'formula', mult: 10 };
  return `<form id="serf" style="margin-top:12px;border-top:1px solid var(--line);padding-top:6px"><label>Name</label><input name="name" value="${esc(e.name || '')}" required placeholder="e.g. 2027 Q1 Leaderboard">
    <div class="f2"><div><label>From</label><input type="date" name="from_day" value="${esc(e.from_day || '')}"></div><div><label>To</label><input type="date" name="to_day" value="${esc(e.to_day || '')}"></div></div>
    <label>Points</label><select name="ptype"><option value="formula" ${p.type !== 'table' ? 'selected' : ''}>Formula: multiplier × √entries ÷ √place</option><option value="table" ${p.type === 'table' ? 'selected' : ''}>Fixed points by place</option></select>
    <div class="f2"><div><label>Multiplier (formula)</label><input name="mult" type="number" value="${esc(p.mult || 10)}"></div><div><label>Points by place (table), comma separated</label><input name="table" value="${esc((p.table || []).join(', '))}" placeholder="100, 70, 50, 40, 30"></div></div>
    <label class="chk"><input type="checkbox" name="itmOnly" ${p.itmOnly ? 'checked' : ''}> Only paid places (ITM) score points</label>
    ${e.id ? `<label class="chk"><input type="checkbox" name="active" ${e.active !== 0 ? 'checked' : ''}> Open (new tournaments can join)</label>` : ''}
    <div class="row"><button class="pri">Save series</button><button type="button" data-act="series-cancel">Cancel</button></div></form>`;
}

/* ---------------- clock (director) ---------------- */
const levels = () => S.data.config.levels;
const clockNow = () => C.clockAt(levels(), S.data.clock, now());
function regInfo(at) {
  const cfg = S.data.config, fin = S.data.tourney.status === 'finished';
  const block = S.data.tourney.status === 'setup' ? C.regBlock(cfg, S.data.tourney.day, at, now()) : '';
  const open = !fin && !block && C.regOpen(cfg.levels, cfg, at);
  return { open, block, left: open ? C.lateRegLeft(cfg.levels, cfg, at) : 0 };
}
// ' · starts 14:00 · late reg until ~16:15' from the start time and the structure (before the clock runs).
function schedText() {
  const sc = C.schedule(S.data.config, S.data.tourney.day);
  const min = S.data.config.minPlayers, n = S.data.summary.remaining;
  return (sc ? ` · starts <b>${C.manilaHM(sc.start)}</b> · late registration until about <b>${C.manilaHM(sc.regEnd)}</b>` : '') + (min ? ` · <b>${n} / ${min}</b> players to start` : '');
}
// Not enough players (or any reason) before the start: cancel the tournament and refund every buy-in.
function refundBox() {
  const d = S.data;
  if (S.refunds || d.tourney.status === 'cancelled') return refundList();
  const live = d.tx.filter((x) => !x.voided && x.kind !== 'payout' && x.kind !== 'bounty');
  if (d.tourney.status !== 'setup' || d.clock.startedAt || !live.length) return '';
  const total = live.reduce((a, x) => a + x.amount, 0);
  return `<div class="card" style="border-color:var(--bad,#c2372f)"><b>Cancel and refund everyone</b> <span class="sub">${live.length} buy-in${live.length === 1 ? '' : 's'} · ${C.peso(total)} to give back${live.some((x) => x.method === 'ticket') ? ' · tickets go back to the players' : ''}. The cage records are cancelled.</span>
    <div class="row" style="margin-top:8px"><input id="rfreason" placeholder="Reason (e.g. not enough players)" value="${d.config.minPlayers && d.summary.remaining < d.config.minPlayers ? `Not enough players (${d.summary.remaining} of ${d.config.minPlayers})` : ''}" style="flex:1;min-width:200px"><select id="rfappr" style="width:auto"><option value="">Approved by…</option>${(d.approvers || []).map((a) => `<option>${esc(a)}</option>`).join('')}</select><button class="bad" data-act="refundall">Cancel tournament · refund all</button></div></div>`;
}
// The refund list comes back from the money records cancelled with the tournament (also after a reload).
const cancelRefunds = () => { const d = S.data, ents = new Map(d.entries.map((e) => [e.id, e])); return d.tx.filter((x) => x.voided && /^Tournament cancelled/.test(x.void_reason || '')).map((x) => { const e = ents.get(x.entry_id) || {}; return { who: e.nick || e.name || 'Guest', member_no: e.member_no || '', kind: x.kind, method: x.method, amount: x.amount, ticket_value: x.ticket_value }; }); };
function refundList() {
  const R = S.refunds || cancelRefunds();
  if (!R.length) return '';
  return `<div class="card" style="border-color:var(--gold)"><b style="color:var(--gold)">Tournament cancelled — give back:</b><table style="margin-top:6px"><tr><th>Player</th><th>Member</th><th>What</th><th class="r">Refund</th></tr>
    ${R.map((x) => `<tr><td><b>${esc(x.who)}</b></td><td>${esc(x.member_no || 'guest')}</td><td>${esc(x.kind)}</td><td class="r num">${x.method === 'ticket' ? `ticket (${C.peso(x.ticket_value)})` : x.amount ? `${C.peso(x.amount)} ${x.method === 'chips' ? 'in chips' : 'cash'}` : 'free'}</td></tr>`).join('')}
    <tr><td colspan="3"><b>Total</b></td><td class="r num"><b>${C.peso(R.reduce((a, x) => a + x.amount, 0))}</b></td></tr></table></div>`;
}
function startBox() {
  const d = S.data, min = d.config.minPlayers || 0, n = d.summary.remaining;
  if (d.tourney.status === 'cancelled') return refundList();
  if (d.tourney.status !== 'setup' || d.clock.startedAt) return '';
  if (!min && !S.startShort) return '';
  return `<div class="note ${n >= min ? 'ok' : 'warn'}"><b>${n} of ${min} players</b> needed to start. ${n >= min ? 'Enough players — press Start when it is time.' : 'Players can still buy in. Not enough by the start time: a supervisor starts it anyway, or cancel and refund (Settings → Cancel / Delete).'}
    ${S.startShort ? `<div class="row" style="margin-top:8px"><select id="stappr" style="width:auto"><option value="">Approved by…</option>${(d.approvers || []).map((a) => `<option>${esc(a)}</option>`).join('')}</select><button class="gold" data-act="start-anyway">Start with ${n} players</button><button data-act="start-x">Cancel</button></div>` : ''}</div>`;
}
function stats() {
  const s = S.data.summary, cfg = S.data.config;
  return `<div class="grid g4">
    <div class="stat"><span>Players left</span><b>${s.remaining}</b>${s.waiting ? `<span class="sub" style="color:var(--gold)">${s.waiting} on the waiting list</span>` : ''}</div>
    <div class="stat"><span>Entries</span><b>${s.entries}</b><div class="sub">${s.buyins} buy-ins · ${s.rebuys} ${esc(plural(cfg.rebuy.label.toLowerCase()))}${cfg.addon.enabled ? ` · ${s.addons} add-ons` : ''}</div></div>
    <div class="stat"><span>Chips in play</span><b>${C.fmt(s.chips)}</b><div class="sub">Average ${C.fmt(s.avg)}${s.avg && clockNow() && levels()[clockNow().idx] && levels()[clockNow().idx].bb ? ' · ' + Math.round(s.avg / levels()[clockNow().idx].bb) + ' BB' : ''}</div></div>
    <div class="stat"><span>Prize pool</span><b style="color:var(--gold)">${C.peso(s.pool)}</b><div class="sub">${s.service || s.leaderboard ? `After ${[s.service ? cfg.prize.servicePct + '% service' : '', s.leaderboard ? cfg.prize.leaderboardPct + '% leaderboard' : ''].filter(Boolean).join(' + ')} · ` : ''}${s.overlay > 0 ? 'Overlay ' + C.peso(s.overlay) : s.overlay < 0 ? 'Kept ' + C.peso(-s.overlay) : 'From players'} · reg. fees ${C.peso(s.fees)}</div></div>
    <div class="stat"><span>ITM</span><b>${s.payouts.places} paid</b><div class="sub">${esc((C.ITM_TEMPLATES.find((t) => t.id === cfg.itm.template) || {}).name || '')}${s.payouts.manual ? ' · manual list' : ''}</div></div>
  </div>`;
}
function clockView() {
  const d = S.data, cfg = d.config, L = cfg.levels;
  const fin = ['finished', 'cancelled'].includes(d.tourney.status);
  const opts = L.map((l, i) => `<option value="${i}">${esc(C.itemLabel(L, i))} · ${esc(C.blindsText(l))} · ${l.minutes} min</option>`).join('');
  return `${adviceBox()}${infoAlerts()}${startBox()}
  <div class="split"><div>
    <div class="clock"><div class="lv" data-clk="label"></div><div class="bl" data-clk="blinds"></div><div class="tm" data-clk="time"></div><div class="nx">Next: <b data-clk="next"></b></div>
      <div class="row" style="justify-content:center;gap:28px;margin-top:10px"><span class="sub">Next break <b data-clk="brk"></b></span><span class="sub">Late reg <b data-clk="reg"></b></span></div></div>
    <div class="ctrl" style="margin-top:12px">
      <button class="go big" data-act="clock" data-a="toggle" data-clk="startbtn" ${fin ? 'disabled' : ''}>Start</button>
      <button class="big" data-act="clock" data-a="prev" ${fin ? 'disabled' : ''}>◀ Previous</button>
      <button class="pri big" data-act="clock" data-a="next" ${fin ? 'disabled' : ''}>Next ▶</button>
      <button class="big" data-act="clock" data-a="reset" ${fin ? 'disabled' : ''}>Reset level</button>
      <button data-act="clock" data-a="add" data-v="-300">−5 min</button><button data-act="clock" data-a="add" data-v="-60">−1 min</button><button data-act="clock" data-a="add" data-v="60">+1 min</button><button data-act="clock" data-a="add" data-v="300">+5 min</button>
    </div>
    ${!fin && (!d.clock.startedAt || clockNow().pre) ? `<div class="row" style="margin-top:10px"><span class="sub">Countdown before Level 1</span> <input id="premin" type="number" min="1" max="120" step="0.5" value="${cfg.preMinutes || 5}" style="width:80px"><span class="sub">min</span><button class="gold" data-act="clock" data-a="countdown">${clockNow().pre ? 'Restart countdown' : 'Start countdown'}</button><span class="sub">The TV shows STARTS IN; Level 1 begins by itself at 0:00.</span></div>` : ''}
    <div class="row" style="margin-top:10px"><select id="goto" style="flex:1">${opts}</select><button data-act="goto">Go to</button><input id="settime" placeholder="mm:ss" style="width:100px"><button data-act="settime">Set time</button></div>
    <h2 style="margin-top:20px">Announcement (TV)</h2>
    <div class="row"><input id="ann" value="${esc(cfg.announcement)}" placeholder="e.g. Add-on at the break · Dinner break 20 min" style="flex:1"><button data-act="ann">Show</button><button data-act="ann-clear">Clear</button></div>
    <div class="row" style="margin-top:10px">
      <button data-act="h4h" class="${cfg.h4h ? 'bad' : ''}">${cfg.h4h ? 'Hand-for-hand ON · turn off' : 'Start hand-for-hand'}</button>
      ${cfg.h4h ? `<button class="gold big" data-act="hand">Hand finished · −${cfg.h4hMinutes} min</button>` : ''}
      <button data-act="reg-toggle" data-clk="regbtn">${cfg.regClosed ? 'Reopen registration' : 'Close registration now'}</button>
      ${d.tourney.status === 'finished' ? `<button data-act="reopen">Reopen tournament</button>` : `<button data-act="finish" class="gold">Finish tournament…</button>`}
    </div>
    ${dealBox()}
  </div><div>${stats()}
    <h2 style="margin-top:18px">Recent</h2><div class="card" style="max-height:420px;overflow:auto">${d.events.slice(0, 30).map(evRow).join('') || '<div class="sub">Nothing yet.</div>'}</div>
  </div></div>`;
}
const evRow = (e) => `<div class="row" style="padding:4px 0;border-bottom:1px solid var(--line);flex-wrap:nowrap"><span class="sub num" style="min-width:44px">${tm(e.at)}</span><span>${esc(e.detail)}</span><span class="sub" style="margin-left:auto">${esc(e.actor)}</span></div>`;
function dealBox() {
  if (!S.deal) return '';
  const act = S.data.entries.filter((e) => e.status === 'active' || e.status === 'waiting');
  const order = S.deal.filter((id) => act.some((e) => e.id === id));
  return `<div class="card" style="margin-top:12px;border-color:var(--gold)"><b>Finish with a deal</b><div class="sub">Put the ${order.length} remaining players in finishing order (winner first). Then pay each one at the Payouts tab — a deal amount different from the list needs a reason.</div>
    ${order.map((id, i) => { const e = act.find((x) => x.id === id); return `<div class="row" style="padding:5px 0"><b style="width:40px">${C.ordinal(i + 1)}</b><span style="flex:1">${esc(nick(e))} <span class="sub">${esc(e.member_no)}</span></span><button data-act="deal-up" data-i="${i}" ${i ? '' : 'disabled'}>↑</button><button data-act="deal-down" data-i="${i}" ${i < order.length - 1 ? '' : 'disabled'}>↓</button></div>`; }).join('')}
    <div class="row" style="margin-top:8px"><button class="gold" data-act="deal-go">Finish in this order</button><button data-act="deal-cancel">Cancel</button></div></div>`;
}

/* ---------------- balance / split ---------------- */
// The player who is big blind next on the full table, and the players to their left, go to the free seats in seat order.
function balanceMoves(bal, e) {
  const on = S.data.entries.filter((x) => x.status === 'active' && x.tbl === bal.from).map((x) => ({ id: x.id, seat: x.seat }));
  return C.nextFromBB(on, e.seat, bal.count || 1).map((p, i) => ({ id: p.id, from: p.seat, table: bal.to, seat: bal.seats ? bal.seats[i] : bal.seat }));
}

/* ---------------- waiting list ---------------- */
// Players who bought in while every seat was taken, in the order they paid; the next free seat is theirs.
const waitList = () => S.data.entries.filter((e) => e.status === 'waiting').sort((a, b) => a.id - b.id);
const seatsLeft = () => S.data.config.tables.filter((t) => t.open).reduce((a, t) => a + t.seats, 0) - S.data.entries.filter((e) => e.status === 'active').length;
const waitNo = (e) => waitList().findIndex((x) => x.id === e.id) + 1;
function waitBox() {
  const W = waitList();
  if (!W.length) return '';
  return `<div class="card" style="margin-bottom:12px;border-color:var(--gold)"><b style="color:var(--gold)">Waiting list · ${W.length}</b> <span class="sub">All seats are taken. The next free seat (a bust, or a table opened in Settings) goes to #1 automatically.</span>
    <table style="margin-top:6px"><tr><th>#</th><th>Player</th><th>Member</th><th>Bought in</th></tr>${W.map((e, i) => `<tr><td><b>${i + 1}</b></td><td><b>${esc(nick(e))}</b> <span class="sub">${esc(e.name)}</span></td><td>${esc(e.member_no || 'guest')}</td><td class="sub num">${tm(e.created_at)}</td></tr>`).join('')}</table>
    ${(() => { const nc = S.data.config.tables.find((t) => !t.open); return nc ? `<button class="gold" data-act="opentable" data-t="${esc(nc.name)}" style="margin-top:8px">Open ${esc(nc.name)} · seat the waiting list</button>` : ''; })()}</div>`;
}

/* ---------------- floor advice ---------------- */
// Floor may play a table 10-handed: the lone player who just started the next table takes Seat 10 instead of a split.
function tenOffer(a) {
  const d = S.data, from = d.config.tables.find((t) => t.name === a.from);
  const lone = d.entries.filter((e) => e.status === 'active' && e.tbl === a.to);
  if (!from || from.seats !== 9 || lone.length !== 1) return '';
  return ` <button data-act="tenseat" data-t="${esc(a.from)}" data-pull="${lone[0].id}">Play 10-handed · ${esc(nick(lone[0]))} to ${esc(a.from)} Seat 10</button>`;
}
// A 10-seat table whose Seat 10 is empty again: offer to go back to 9 seats (the Floor decides).
function nineNotes() {
  const d = S.data, act = d.entries.filter((e) => e.status === 'active');
  return d.config.tables.filter((t) => t.open && t.seats === 10 && !act.some((e) => e.tbl === t.name && e.seat === 10))
    .map((t) => `<div class="note"><b>${esc(t.name)} Seat 10 is empty.</b> Back to 9 seats? <button data-act="tenseat" data-t="${esc(t.name)}" data-n="9">${esc(t.name)} back to 9 seats</button></div>`).join('');
}
function adviceBox() {
  const d = S.data;
  if (S.plan) return planBox();
  // Combining tables is up to the Floor (move players by hand), so only balance / close advice shows here.
  const a = (d.advice || []).filter((x) => (x.kind !== 'break' && x.kind !== 'final') || (d.config.balance && d.config.balance.combinePrompts))[0];
  if (!a || d.tourney.status === 'finished') return '';
  if (a.kind === 'close') return `<div class="advice"><b class="t">${esc(a.table)} is empty.</b> <button class="gold" data-act="close-table" data-t="${esc(a.table)}">Close ${esc(a.table)}</button></div>`;
  if (a.kind === 'final') return `<div class="advice"><b class="t">Final table:</b> ${a.players} players left. Everyone draws a new seat at <b>${esc(a.table)}</b>. <button class="gold" data-act="plan" data-k="final" data-t="${esc(a.table)}">Draw final table seats</button></div>`;
  if (a.kind === 'break') return `<div class="advice"><b class="t">${a.left} players left · combine ${esc(a.table)} into ${esc((a.into || []).join(' / '))}:</b> its ${a.players} players move to the free seats there and ${esc(a.table)} closes. <button class="gold" data-act="plan" data-k="break" data-t="${esc(a.table)}">Draw new seats for ${esc(a.table)}</button></div>`;
  if (a.kind === 'balance') return `<div class="advice">${(a.count || 1) > 1 ? `<b class="t">Split ${esc(a.from)} → ${esc(a.to)} · ${a.after[0]} / ${a.after[1]}:</b> after this hand, the player who is big blind next on <b>${esc(a.from)}</b> and the next ${a.count - 1} to their left (${a.count} players) move to <b>${esc(a.to)}</b> seats ${a.seats.join(', ')}. More buy-ins coming at the same time? Wait, and split once they are seated.${a.after[1] - a.count <= 3 ? ` Or don't open ${esc(a.to)} yet: <button data-act="hold" data-t="${esc(a.to)}">Keep ${esc(a.to)} closed · player waits</button>` : ''}${tenOffer(a)}` : `<b class="t">Balance tables:</b> ${esc(a.from)} has ${a.diff} more players than ${esc(a.to)}. Move one player from <b>${esc(a.from)}</b> to <b>${esc(a.to)} seat ${a.seat}</b> — the player who will be big blind next.`}
    ${S.route.view === 'tables' ? `<button class="gold" data-act="balance-pick" data-from="${esc(a.from)}" data-to="${esc(a.to)}" data-seat="${a.seat}" data-seats="${(a.seats || [a.seat]).join(',')}" data-count="${a.count || 1}">${S.moveTo && S.moveTo.balance ? 'Now tap the player on ' + esc(a.from) + ' who is big blind next' : (a.count || 1) > 1 ? 'Choose the big blind' : 'Choose the player'}</button>` : `<a href="#/t/${S.tid}/tables"><button class="gold">Go to Tables</button></a>`}</div>`;
  return '';
}
function planBox() {
  const p = S.plan, ents = new Map(S.data.entries.map((e) => [e.id, e]));
  return `<div class="advice"><b class="t">${p.why === 'final' ? 'Final table at ' + esc(p.table) : 'Break ' + esc(p.table)} — new seats</b>
    <div class="grid g3" style="margin:10px 0">${p.moves.slice().sort((a, b) => a.table.localeCompare(b.table) || a.seat - b.seat).map((m) => `<div><b>${esc(nick(ents.get(m.id)))}</b> <span class="sub">${esc(m.from.table)} #${m.from.seat}</span> → <b style="color:var(--gold)">${esc(m.table)} seat ${m.seat}</b></div>`).join('')}</div>
    <div class="row"><button class="gold" data-act="plan-go">Confirm — move everyone</button><button data-act="plan" data-k="${p.why}" data-t="${esc(p.table)}">Draw again</button><button data-act="plan-cancel">Cancel</button></div></div>`;
}

/* ---------------- cage / registration ---------------- */
// Typed (or picked) ticket serial: checked at once, so the cage knows before pressing Buy-in whether it can be used.
const SERIAL_RE = /^(\d{2})(0[1-9]|1[0-2])(\d{3,4})([A-Z])$/;
const serialOf = (v) => { const m = SERIAL_RE.exec(String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '')); return m ? `${m[1]}-${m[2]}-${m[3]}-${m[4]}` : ''; };
let tcheckTimer;
function checkTicket() {
  clearTimeout(tcheckTimer);
  const v = S.tserial.trim(), s = serialOf(v);
  const redraw = () => { const a = document.activeElement, pos = a && a.id === 'tserial' ? a.selectionStart : null; render(); if (pos != null) { const n = $('tserial'); if (n) { n.focus(); n.setSelectionRange(pos, pos); } } };
  if (!v) { S.tcheck = null; redraw(); return; }
  if (!s) { S.tcheck = { serial: '', partial: true }; redraw(); return; }
  if (S.tcheck && S.tcheck.serial === s && !S.tcheck.loading) return;
  S.tcheck = { serial: s, loading: true }; redraw();
  tcheckTimer = setTimeout(async () => {
    try { const r = await api(`/tickets/${encodeURIComponent(s)}?tourney=${S.tid}`); if (S.tcheck && S.tcheck.serial === s) S.tcheck = { serial: s, t: r.ticket, problem: r.problem }; }
    catch (e) { if (S.tcheck && S.tcheck.serial === s) S.tcheck = { serial: s, problem: e.message }; }
    redraw();
  }, 250);
}
function ticketCheckBox() {
  const c = S.tcheck; if (!c) return '';
  if (c.partial) return '<div class="sub" style="margin-top:6px">Type the whole serial: like 26-12-001-A (year-month-number-letter).</div>';
  if (c.loading) return '<div class="sub" style="margin-top:6px">Checking the ticket…</div>';
  const t = c.t;
  if (!t || c.problem) return `<div class="note bad" style="margin-top:6px">✕ <b>Cannot use this ticket.</b> ${esc(c.problem || 'Not found.')}${t ? `<div class="sub">${esc(t.serial)} · ${C.peso(t.value)} · ${esc(t.reason_label)} · given to ${esc(t.member_name || '—')}${t.member_no ? ' #' + esc(t.member_no) : ''}</div>` : ''}</div>`;
  return `<div class="note ok" style="margin-top:6px">✓ <b>Good ticket ${esc(t.serial)} · worth ${C.peso(t.value)}</b> · ${t.for_tourney ? 'for this tournament' : t.only_for ? 'only ' + esc(t.only_for) : 'any tournament'} · valid until ${esc(t.valid_to)}
    <div class="sub">${esc(t.reason_label)}${t.source ? ' · ' + esc(t.source) : ''} · given to ${esc(t.member_name || '—')}${t.member_no ? ' #' + esc(t.member_no) : ''}${t.member_no && S.sel && S.sel.member_no && t.member_no !== S.sel.member_no ? ' — <b>another player\'s ticket: fine, anyone holding it may use it</b>' : ''}<div class="sub">A button it cannot pay (price above ${C.peso(t.value)}) is greyed out.</div></div></div>`;
}
// A button the checked ticket cannot pay (not good, or worth less than this price).
const ticketBlocks = (price) => S.method === 'ticket' && (!S.tcheck || !S.tcheck.t || !!S.tcheck.problem || S.tcheck.t.value < price);
// The selected member's tickets that can pay in this tournament (for this one, or any): picked with one tap.
function myTickets() {
  const m = S.sel; if (!m || !m.member_no) return [];
  const k = S.tid + '|' + m.member_no;
  if (S.mtk.k !== k) {
    // Another player: forget the ticket chosen for the one before.
    S.mtk = { k, list: [] }; S.tserial = ''; S.tcheck = null; if (S.method === 'ticket') S.method = 'cash';
    api(`/tickets/for?tourney=${S.tid}&member_no=${encodeURIComponent(m.member_no)}`).then((r) => { if (S.mtk.k === k) { S.mtk.list = r.tickets || []; if (S.mtk.list.length) safeRender(); } }).catch(() => {});
  }
  return S.mtk.list;
}
function cageView() {
  const d = S.data, cfg = d.config, at = clockNow(), reg = regInfo(at), m = S.sel;
  myTickets(); // first: a new player resets the ticket choice before anything is drawn
  const bty = cfg.bounty ? cfg.bounty.amount : 0;
  const price = (p) => p.contrib + p.fee + (p === cfg.addon ? 0 : bty);
  const pay = d.entries.filter((e) => e.place && !e.paid_at && (e.due > 0 || e.due_note) && e.status !== 'void').sort((a, b) => a.place - b.place);
  let mine = [], activeE = null, waitE = null, rebuysUsed = 0;
  if (m) { mine = d.entries.filter((e) => e.status !== 'void' && (m.member_no ? e.member_no === m.member_no : e.id === m.entry_id)); activeE = mine.find((e) => e.status === 'active'); waitE = mine.find((e) => e.status === 'waiting'); rebuysUsed = mine.reduce((a, e) => a + e.rebuys, 0); }
  // Late entry (supervisor): after registration / the add-on break closed, for a player who was already sitting in.
  const addShut = C.addonClosed(cfg, at), lateOk = at.started && d.tourney.status === 'running' && (!reg.open || (cfg.addon.enabled && addShut && at.idx >= C.addonBreak(cfg)));
  const late = lateOk && S.lateBy;
  const can = { buyin: m && !mine.length && (reg.open || late), rebuy: m && cfg.rebuy.enabled && (reg.open || late) && mine.length && !waitE && (!activeE || cfg.rebuy.whileActive || late) && (!cfg.rebuy.max || rebuysUsed < cfg.rebuy.max), addon: m && (!addShut || (late && cfg.addon.enabled && at.idx >= C.addonBreak(cfg))) && ((activeE && d.tx.filter((x) => !x.voided && x.kind === 'addon' && x.entry_id === activeE.id).length < cfg.addon.max) || (late && !activeE && mine.some((e) => e.status === 'busted'))) };
  const promo = S.method === 'ticket' ? '' : S.promo;
  const bPart = (p) => (p === cfg.addon ? 0 : bty);
  const priceText = (p, k) => S.method === 'ticket' ? `Ticket · worth ${C.peso(price(p))}` : promo === 'dress' && k === 'rebuy' ? `${C.peso(Math.round(p.contrib * (100 - cfg.rebuy.promoPct) / 100) + p.fee + bty)} · −${cfg.rebuy.promoPct}% (list ${C.peso(price(p))})` : promo === 'dress' ? `${C.peso(price(p))} · no discount` : promo === 'feewaived' ? `${C.peso(p.contrib + bPart(p))} · FEE WAIVED` : promo === 'special' ? `Special ${S.pprice !== '' ? C.peso(Number(S.pprice)) : '₱…'} (list ${C.peso(price(p))})` : `${C.peso(price(p))}${p.fee || bPart(p) ? ` (${C.peso(p.contrib)}${bPart(p) ? ' + ' + C.peso(bPart(p)) + ' bounty' : ''}${p.fee ? ' + ' + C.peso(p.fee) + ' reg. fee' : ''})` : ''}`;
  // A ticket pays one Buy-in / Re-Entry / Add-on: on a Double it pays the first half (the second half is chosen below).
  const btn = (k, label, p, cls, dbl) => { const single = price(p); if (dbl) p = { ...p, contrib: p.doubleContrib ?? p.contrib * 2, fee: p.doubleFee ?? p.fee, stack: p.stack * 2 }; const tb = ticketBlocks(dbl ? single : price(p)); return `<button class="${can[k] && !tb ? cls : ''} big" data-act="register" data-k="${k}" ${dbl ? 'data-double="1"' : ''} ${can[k] && !readOnly() && !tb ? '' : 'disabled'} ${tb && S.tcheck && S.tcheck.t && !S.tcheck.problem ? `title="The ticket is worth ${C.peso(S.tcheck.t.value)}; this costs ${C.peso(price(p))}"` : ''} style="flex:1">${dbl ? 'Double ' : ''}${label}<br><small>${priceText(p, k)} · ${C.fmt(p.stack)} chips</small></button>`; };
  // Add-on break: Buy-in / Re-Entry + Add-on (or Double Add-on) in one press; the player sits down with all the chips.
  // A ticket pays the Buy-in / Re-Entry; the add-on is then cash / chips (chosen under "second half").
  const comboBtn = (dbl) => {
    const k = mine.length ? 'rebuy' : 'buyin', R = k === 'buyin' ? cfg.buyin : cfg.rebuy, name = k === 'buyin' ? 'Buy-in' : cfg.rebuy.label, A = cfg.addon, aAmt = (dbl ? A.doubleContrib ?? A.contrib * 2 : A.contrib) + (dbl ? A.doubleFee ?? A.fee : A.fee);
    const used = k === 'rebuy' && R.mode === 'rebuy' || activeE ? ((activeE || mine.slice().sort((x, y) => y.id - x.id)[0] || {}).id) : 0;
    const ok = can[k] && reg.open && !addShut && promo !== 'special' && !(used && d.tx.filter((x) => !x.voided && x.kind === 'addon' && x.entry_id === used).length >= A.max) && !ticketBlocks(price(R)) && !(S.method === 'ticket' && S.trest === 'ticket');
    const rAmt = promo === 'dress' && k === 'rebuy' ? Math.round(R.contrib * (100 - R.promoPct) / 100) + R.fee + bty : promo === 'feewaived' ? R.contrib + bty : price(R);
    const money = S.method === 'ticket' ? `Ticket + ${C.peso(aAmt)} ${S.trest === 'chips' ? 'chips' : 'cash'}` : `${C.peso(rAmt)} + ${C.peso(aAmt)} = ${C.peso(rAmt + aAmt)}`;
    return `<button class="${ok ? 'pri' : ''} big" data-act="register" data-k="${k}" data-with="${dbl ? 'double' : 'single'}" ${ok && !readOnly() ? '' : 'disabled'} style="flex:1">${esc(name)} + ${dbl ? 'Double ' : ''}Add-on<br><small>${money} · ${C.fmt(R.stack + A.stack * (dbl ? 2 : 1))} chips</small></button>`;
  };
  const comboName = mine.length ? cfg.rebuy.label : 'Buy-in';
  const combos = m && cfg.addon.enabled && !addShut && (mine.length ? cfg.rebuy.enabled && !waitE : reg.open) ? `<div class="row" style="margin-top:8px;align-items:stretch">${comboBtn(false)}${cfg.addon.double ? comboBtn(true) : ''}</div>${S.method === 'ticket' ? `<div class="sub" style="margin-top:4px">${esc(comboName)} + Add-on: the ticket pays the ${esc(comboName)}; the Add-on is paid in cash or chips. With a 2nd ticket, press them one after the other.</div>` : ''}` : '';
  return `<div class="split"><div>
    <div class="note ${reg.open ? 'ok' : 'warn'}">${reg.open ? `Registration open${reg.left != null && at.started ? ' · closes in <b data-clk="reg"></b>' : schedText()}` : reg.block ? esc(reg.block) : 'Registration is closed.'}${cfg.addon.enabled ? (C.addonClosed(cfg, at) ? ` · <span class="sub">${esc(C.addonClosed(cfg, at))}</span>` : ' · <b>Add-on open now</b>') : ''}</div>
    <div class="row" style="margin:-2px 0 10px"><span class="sub">80 mm printer (this computer):</span><select id="pmode" style="width:auto">${PRINT_MODES.map(([k, l]) => `<option value="${k}" ${printMode() === k ? 'selected' : ''}>${l}</option>`).join('')}</select><button class="link" data-act="print-test">Test print</button></div>
    ${S.ticket ? ticketBox() : ''}
    ${lateOk ? `<div class="row" style="margin:6px 0 10px"><span class="sub">Player already sitting in but not entered in time?</span><select id="lateby" style="width:auto"><option value="">Late entry approved by…</option>${(d.approvers || []).map((a) => `<option ${S.lateBy === a ? 'selected' : ''}>${esc(a)}</option>`).join('')}</select>${S.lateBy ? `<span class="pill itm">Late entry on · ${esc(S.lateBy)}</span>` : ''}</div>` : ''}
    ${reg.open && seatsLeft() === 0 ? `<div class="note warn">All seats are taken${waitList().length ? ` · ${waitList().length} on the waiting list` : ''}. A new buy-in goes on the waiting list and is seated when a player busts or a table is opened.</div>` : ''}
    <div class="tap"><div style="flex:1;min-width:240px"><b>Tap the member card</b> on the reader, or type a member number / name.<div class="sub">Guests without a card: use the guest box below.</div></div>
      <div style="flex:1;min-width:240px;position:relative"><input id="mq" placeholder="Member number or name" autocomplete="off" value="${esc(S.q)}"><div class="sugg" id="msugg">${S.search.map((x, i) => `<button data-act="pick" data-i="${i}"><b>#${esc(x.member_no)}</b> ${esc(x.nickname || x.name)} <span class="sub">${esc(x.nationality || '')}</span></button>`).join('')}</div></div></div>
    ${S.selErr ? `<div class="note bad">${esc(S.selErr)}</div>` : ''}
    ${m ? `<div class="mcard" style="margin-top:12px">${m.member_no ? `<div class="photo" id="mphoto">${esc((m.nickname || m.name || '?').slice(0, 2).toUpperCase())}</div>` : ''}<div style="flex:1">
      <div class="cond" style="font-size:30px;font-weight:700">${esc(m.nickname || m.name)}</div><div>${esc(m.name)} ${m.member_no ? `· <b>#${esc(m.member_no)}</b>` : `· guest${m.entry_id ? ' <b>G-' + m.entry_id + '</b>' : ''}`} ${m.nationality ? '· ' + esc(m.nationality) : ''} ${m.card_uid ? '<span class="pill run">card ✓</span>' : m.member_no ? '<span class="pill setup">typed, no card</span>' : ''}</div>
      <div class="sub" style="margin-top:4px">${mine.length ? `In this tournament: ${1 + rebuysUsed} entr${rebuysUsed ? 'ies' : 'y'}${activeE ? ` · playing at <b>${esc(activeE.tbl)} seat ${activeE.seat}</b>` : waitE ? ` · <b style="color:var(--gold)">waiting list #${waitNo(waitE)}</b>` : ' · busted'}${activeE && activeE.addons ? ' · add-on taken' : ''}` : 'Not in this tournament yet.'}</div>
      <div class="row" style="margin-top:10px"><span class="sub">Paid with</span><div class="seg">${['cash', 'chips', 'ticket'].map((k) => `<button data-act="method" data-k="${k}" class="${S.method === k ? 'on' : ''}">${{ cash: 'Cash', chips: 'Chips', ticket: 'Ticket 門票' }[k]}</button>`).join('')}</div><button class="link" data-act="sel-clear" style="margin-left:auto">Clear</button></div>
      ${myTickets().length ? `<div class="note ok" style="margin-top:8px">🎟 <b>${esc(m.nickname || m.name)} has ${myTickets().length} ticket${myTickets().length > 1 ? 's' : ''} for this tournament</b> — tap one to use it:<div class="row" style="margin-top:6px">${myTickets().map((t) => `<button data-act="usetk" data-k="${esc(t.serial)}" class="${S.method === 'ticket' && S.tserial.toUpperCase() === t.serial ? 'gold' : ''}">${esc(t.serial)} · ${C.peso(t.value)}<br><small>${t.for_tourney ? 'for this tournament' : t.only_for ? 'only ' + esc(t.only_for) : 'any tournament'} · until ${esc(t.valid_to)} · ${esc(t.reason_label)}</small></button>`).join('')}</div></div>` : ''}
      ${S.method === 'ticket' ? `<div class="row" style="margin-top:8px"><span class="sub">Serial on the ticket</span><input id="tserial" placeholder="26-12-001-A" value="${esc(S.tserial)}" autocomplete="off" style="width:200px;text-transform:uppercase;letter-spacing:.05em;font-weight:600"><span class="sub">Anyone holding the ticket may use it. One ticket = one Buy-in / Re-Entry / Add-on, up to its price (no change given). Checked as you type.</span></div>${ticketCheckBox()}
      ${(cfg.rebuy.enabled && cfg.rebuy.double) || (cfg.addon.enabled && cfg.addon.double) ? `<div class="row" style="margin-top:6px"><span class="sub">Double: the ticket pays half. Second half</span><div class="seg">${[['cash', 'Cash'], ['chips', 'Chips'], ['ticket', '2nd ticket']].map(([k, l]) => `<button data-act="trest" data-k="${k}" class="${S.trest === k ? 'on' : ''}">${l}</button>`).join('')}</div>${S.trest === 'ticket' ? `<input id="tserial2" placeholder="2nd serial 26-12-002-C" value="${esc(S.tserial2)}" autocomplete="off" style="width:190px;text-transform:uppercase;font-weight:600">` : ''}</div>` : ''}` : ''}
      ${S.method !== 'ticket' ? `<div class="row" style="margin-top:8px"><span class="sub">Price</span><div class="seg">${[['', 'Normal'], ...(cfg.rebuy.enabled && cfg.rebuy.promoPct ? [['dress', `${esc(cfg.rebuy.promoLabel || 'Discount')} −${cfg.rebuy.promoPct}%`]] : []), ['feewaived', 'Fee waived'], ['special', 'Special price']].map(([k, l]) => `<button data-act="promo" data-k="${k}" class="${S.promo === k ? 'on' : ''}">${l}</button>`).join('')}</div></div>
      ${S.promo === 'dress' ? `<div class="note ok" style="margin-top:6px">${esc(cfg.rebuy.label)} only · ${esc(cfg.rebuy.promoLabel || 'Discount')}: pays ${C.peso(Math.round(cfg.rebuy.contrib * (100 - cfg.rebuy.promoPct) / 100) + cfg.rebuy.fee + bty)} instead of ${C.peso(price(cfg.rebuy))} · only ${C.peso(Math.round(cfg.rebuy.contrib * (100 - cfg.rebuy.promoPct) / 100))} goes into the prize pool · full chips.</div>` : ''}
      ${S.promo && S.promo !== 'dress' ? `<div class="row" style="margin-top:6px">${S.promo === 'special' ? `<input id="pprice" type="number" placeholder="Price ₱" value="${esc(S.pprice)}" style="width:120px">` : ''}<input id="preason" placeholder="Reason (printed on the receipt)" value="${esc(S.preason)}" style="flex:1;min-width:160px"><select id="pappr" style="width:auto"><option value="">Approved by…</option>${(d.approvers || []).map((a) => `<option ${S.pappr === a ? 'selected' : ''}>${esc(a)}</option>`).join('')}</select></div>` : ''}` : ''}
      <div class="row" style="margin-top:10px;align-items:stretch">${btn('buyin', 'Buy-in', cfg.buyin, 'go')}${cfg.rebuy.enabled ? btn('rebuy', esc(cfg.rebuy.label), cfg.rebuy, 'pri') : ''}${cfg.rebuy.enabled && cfg.rebuy.double ? btn('rebuy', esc(cfg.rebuy.label), cfg.rebuy, 'pri', true) : ''}${cfg.addon.enabled ? btn('addon', 'Add-on', cfg.addon, 'gold') : ''}${cfg.addon.enabled && cfg.addon.double ? btn('addon', 'Add-on', cfg.addon, 'gold', true) : ''}</div>${combos}
    </div></div>` : ''}
    <div class="row" style="margin-top:12px"><input id="guest" placeholder="New guest: name (no member card)" value="${esc(S.guest)}" style="max-width:300px"><button data-act="guest">Use guest</button></div>
    ${guestChips()}
    ${bountyBox()}
    <h2 style="margin-top:22px">Prizes to pay</h2>
    <div class="card" style="padding:0"><table><tr><th>Place</th><th>Player</th><th class="r">Prize</th><th></th></tr>
      ${pay.map((e) => `<tr><td><b>${placeText(e)}</b></td><td>${esc(nick(e))} <span class="sub">${esc(e.member_no)}</span></td><td class="r num"><b>${esc(C.prizeText(e.due, e.due_note))}</b></td>
        <td class="r"><button data-act="payfor" data-k="prize" data-id="${e.id}" ${readOnly() ? 'disabled' : ''}>Pay…</button></td></tr>${S.payFor === e.id && S.payKind !== 'bounty' ? `<tr><td colspan="4">${payForm(e)}</td></tr>` : ''}`).join('') || '<tr><td colspan="4" class="sub">Nobody to pay right now.</td></tr>'}</table></div>
  </div><div>
    ${stats()}
    <h2 style="margin-top:18px">Money records</h2><div class="card" style="padding:0;max-height:620px;overflow:auto"><table><tr><th>Time</th><th>What</th><th>Player</th><th class="r">₱</th><th></th></tr>
      ${d.tx.map((x) => { const e = d.entries.find((y) => y.id === x.entry_id); return `<tr class="${x.voided ? 'dim' : ''}"><td class="num sub">${tm(x.at)}</td><td>${isDouble(x) ? 'Double ' : ''}${esc(x.kind === 'rebuy' ? cfg.rebuy.label : { buyin: 'Buy-in', addon: 'Add-on', payout: 'Prize paid', bounty: 'Bounty paid' }[x.kind])} <span class="sub">${esc(x.method)}</span>${x.promo ? ` <span class="pill itm">${x.promo === 'feewaived' ? 'fee waived' : x.promo === 'dress' ? esc(x.note || 'discount') : 'special'}</span>` : ''}${x.method === 'ticket' ? ` <span class="pill">ticket ${C.peso(x.ticket_value)}${(/Ticket (\d\d-\d\d-\d{3,4}-[A-Z])/.exec(x.note || '') || [])[1] ? ' · ' + (/Ticket (\d\d-\d\d-\d{3,4}-[A-Z])/.exec(x.note || '') || [])[1] : ''}</span>` : ''}${x.kind === 'payout' || x.kind === 'bounty' ? (x.card_uid ? ' <span class="pill run">card ✓</span>' : x.approved_by ? ` <span class="pill">ID: ${esc(x.approved_by)}</span>` : '') : ''}${x.voided ? `<div class="sub">Cancelled: ${esc(x.void_reason)}</div>` : ''}</td><td>${e ? esc(nick(e)) : ''}</td><td class="r num">${x.kind === 'payout' || x.kind === 'bounty' ? '−' : ''}${C.fmt(x.amount)}</td>
        <td class="r">${x.voided ? '' : S.voidId === x.id ? `<div class="row" style="flex-wrap:nowrap"><input id="vreason" placeholder="Why?" style="width:140px"><button class="bad" data-act="void-go" data-id="${x.id}">Cancel it</button></div>` : `<span style="white-space:nowrap">${printMode() === 'off' ? '' : `<button class="link" data-act="reprint" data-id="${x.id}" data-k="receipt" title="${x.kind === 'payout' ? 'Reprint the prize receipt' : x.kind === 'bounty' ? 'Print the receipt again' : 'Reprint the Player\'s copy'}">🧾</button>${x.kind !== 'payout' && x.kind !== 'bounty' && e && (e.status === 'active' || e.status === 'waiting') ? `<button class="link" data-act="reprint" data-id="${x.id}" data-k="seat" title="Reprint the Dealer\'s copy">💺</button>` : ''}`}<button class="link" data-act="void" data-id="${x.id}">Cancel</button></span>`}</td></tr>`; }).join('') || '<tr><td colspan="5" class="sub">No money yet.</td></tr>'}</table></div>
  </div></div>`;
}
function ticketBox() {
  const t = S.ticket;
  return `<div class="ticket" style="margin-bottom:12px"><div class="sub">${esc(t.label)}${t.addon ? ' + ' + esc(t.addon.label) : ''} · ${esc(t.who)} · ${t.ticket ? `ticket ${esc(t.ticket.serial)} (${C.peso(t.ticket.value)})` : `${C.peso(t.amount)} ${esc(t.method)}`}${t.addon ? ` + ${C.peso(t.addon.amount)} ${esc(t.addon.method)}${t.ticket ? '' : ` = <b>${C.peso(t.amount + t.addon.amount)}</b>`} · <b>${C.fmt(t.addon.total_chips)} chips</b>` : ''}</div>
    ${t.seat ? `<div class="big">${esc(t.seat.table)} · SEAT ${t.seat.seat}</div><div class="sub">Show the player to this seat.</div>` : t.waiting ? `<div class="big" style="color:var(--gold)">WAITING LIST #${t.waiting}</div><div class="sub">All seats are taken. The player waits near the tables; the Floor calls them when a seat opens.</div>` : `<div class="cond" style="font-size:30px;color:var(--gold)">${esc(t.label)} recorded</div>`}
    ${t.cash_split && (t.cash_split.fee || t.addon) ? `<div class="note" style="margin-top:8px">Cash: <b>${C.peso(t.cash_split.pool)}</b> into the tournament cash${t.cash_split.fee ? ` · <b>${C.peso(t.cash_split.fee)}</b> fee into the cash float (operation money). 獎池放錦標賽現金，報名費放現金流。` : '. 放錦標賽現金。'}</div>` : ''}
    <div class="row" style="justify-content:center;margin-top:8px">${printMode() === 'off' ? '' : '<button data-act="print">Print again</button>'}<button data-act="ticket-close">OK</button></div></div>`;
}
// Bounties waiting to be collected, one line per player who knocked others out.
function bountyList() {
  const d = S.data, ents = new Map(d.entries.map((e) => [e.id, e])), by = new Map();
  for (const v of d.entries) if (v.elim_by && v.bounty > 0 && !v.bounty_paid_at && v.status !== 'void') {
    const k = ents.get(v.elim_by); if (!k) continue;
    const key = k.member_no || 'e' + k.id, w = by.get(key) || { entry: k, victims: [], amount: 0 };
    if (k.id > w.entry.id) w.entry = k;
    w.victims.push(v); w.amount += v.bounty; by.set(key, w);
  }
  return [...by.values()].sort((a, b) => b.amount - a.amount);
}
function bountyBox() {
  const cfg = S.data.config; if (!cfg.bounty || !cfg.bounty.amount) return '';
  const list = bountyList();
  return `<h2 style="margin-top:22px">Bounties to collect · ${C.peso(cfg.bounty.amount)} each</h2><div class="card" style="padding:0"><table><tr><th>Player</th><th>Knocked out</th><th class="r">Bounty</th><th></th></tr>
    ${list.map((w) => `<tr><td><b>${esc(nick(w.entry))}</b> <span class="sub">${esc(w.entry.member_no || 'guest')}</span></td><td class="sub">${w.victims.map((v) => esc(v.elim_by === v.id ? nick(v) + ' (own bounty)' : nick(v))).join(', ')}</td><td class="r num"><b>${C.peso(w.amount)}</b></td>
      <td class="r"><button data-act="payfor" data-k="bounty" data-id="${w.entry.id}" ${readOnly() ? 'disabled' : ''}>Pay…</button></td></tr>${S.payFor === w.entry.id && S.payKind === 'bounty' ? `<tr><td colspan="4">${payForm(w.entry, w.amount)}</td></tr>` : ''}`).join('') || '<tr><td colspan="4" class="sub">No bounty to pay right now.</td></tr>'}</table></div>`;
}
const placeText = (e) => e.place_to && e.place_to !== e.place ? `${C.ordinal(e.place)}–${C.ordinal(e.place_to)}` : C.ordinal(e.place);
// Guests already in this tournament, one tap each (no typing for a re-entry / add-on). Out first, newest out on top.
// The guest code (G-12) is printed on their seat card and receipt, so the Cage matches the slip to the button.
const gcode = (e) => 'G-' + e.id;
function guestChips() {
  // One button per guest: their latest entry (a re-entry starts a new one).
  const last = new Map();
  for (const e of S.data.entries) if (!e.member_no && e.status !== 'void') { const k = e.name.trim().toLowerCase(); if (!last.has(k) || last.get(k).id < e.id) last.set(k, e); }
  const G = [...last.values()];
  if (!G.length) return '';
  const rank = { busted: 0, waiting: 1, active: 2 };
  G.sort((a, b) => (rank[a.status] ?? 3) - (rank[b.status] ?? 3) || (b.busted_at || 0) - (a.busted_at || 0) || a.id - b.id);
  return `<div style="margin-top:10px"><div class="sub" style="margin-bottom:6px">Guests in this tournament — tap one for ${esc(S.data.config.rebuy.label)} / Add-on:</div><div class="row" style="gap:6px">${G.map((e) => `<button data-act="guest-pick" data-id="${e.id}" class="${S.sel && S.sel.entry_id === e.id ? 'gold' : e.status === 'busted' ? 'pri' : ''}" style="text-align:left;line-height:1.25"><b>${esc(e.name)}</b> <span class="sub">${gcode(e)}</span><div class="sub" style="font-size:12px">${e.status === 'busted' ? `Out${e.busted_level ? ' · ' + esc(e.busted_level) : ''}` : e.status === 'waiting' ? 'Waiting list' : `${esc(e.tbl)} seat ${e.seat}`}${e.rebuys ? ` · R${e.rebuys}` : ''}</div></button>`).join('')}</div></div>`;
}

// Paying a prize: the winner taps their own member card first (a guest: a supervisor checks the ID).
// Ticket prize: a new serial, or the serial already handed out before the payout (entered at the Cage as a presale).
const ticketPrizes = (e) => (((S.data.summary.payouts.rows || [])[e.place - 1] || {}).prizes || []).filter((p) => p.kind === 'ticket' && p.value > 0);
function adoptOf(e) {
  if (S.adopt && S.adopt.entry === e.id) return S.adopt;
  const a = S.adopt = { entry: e.id, mode: '', serial: '', found: [], loaded: false }, ps = ticketPrizes(e), tid = (ps.find((p) => p.tourney_id) || {}).tourney_id;
  if (!ps.length || !tid || !e.member_no) { a.loaded = true; return a; }
  api(`/tickets/for?tourney=${tid}&member_no=${encodeURIComponent(e.member_no)}`).then((r) => { a.found = (r.tickets || []).filter((t) => t.reason === 'presale' && ps.some((p) => p.value === t.value)); if (a.found.length === 1) a.serial = a.found[0].serial; }).catch(() => {}).finally(() => { a.loaded = true; if (S.adopt === a) safeRender(); });
  return a;
}
// A member who already holds a presale ticket: the Cage must say whether it is this prize or one they really bought.
const adoptReady = (e) => { if (!ticketPrizes(e).length || S.data.config.test) return true; const a = adoptOf(e); return a.loaded && (a.mode === 'old' ? !!serialOf(a.serial) : a.mode === 'new' || !a.found.length); };
function adoptBox(e) {
  if (!ticketPrizes(e).length || S.data.config.test) return '';
  const a = adoptOf(e), mode = a.mode || (a.found.length ? '' : 'new');
  return `<div class="note ${a.found.length && !a.mode ? 'warn' : ''}" style="margin-bottom:8px">🎟 <b>Prize ticket</b>${a.found.length ? ` · ${esc(nick(e))} already holds presale ticket ${a.found.map((t) => `<b>${esc(t.serial)}</b>`).join(', ')}. Is it this prize?` : ''}
    <div class="row" style="margin-top:6px"><div class="seg"><button data-act="adopt" data-k="new" class="${mode === 'new' ? 'on' : ''}">New serial${a.found.length ? ' (they bought the other one)' : ''}</button><button data-act="adopt" data-k="old" class="${mode === 'old' ? 'on' : ''}">Already handed out</button></div>
    ${mode === 'old' ? `<input id="adoptser" placeholder="26-12-019-U" value="${esc(a.serial)}" autocomplete="off" style="width:170px;text-transform:uppercase;font-weight:600"><span class="sub">This serial becomes the prize ticket and its presale cash (nobody paid it) is cancelled.</span>` : ''}</div></div>`;
}
// Correct the places from the paper sheet: finished, no prize paid yet.
const canPlaces = () => S.data.tourney.status === 'finished' && !readOnly() && !(S.data.config.bounty && S.data.config.bounty.amount) && !S.data.tx.some((x) => x.kind === 'payout' && !x.voided);
function placesForm() {
  const latest = new Map(); // one line per player: their last entry
  for (const e of S.data.entries) if (e.status !== 'void') { const k = e.member_no || 'g' + e.id; if (!latest.has(k) || latest.get(k).id < e.id) latest.set(k, e); }
  const list = [...latest.values()].sort((a, b) => (a.place || 999) - (b.place || 999) || baseNick(a).localeCompare(baseNick(b))), P = S.placeEdit;
  const dup = P.order.filter(Boolean).length !== new Set(P.order.filter(Boolean)).size, full = P.order.every(Boolean);
  return `<div class="card" style="margin-top:12px;border-color:var(--gold)"><b>Correct places</b><div class="sub">Choose who finished in each paid place, as on the paper sheet. Everyone else keeps their order below. No prize may be paid yet.</div>
    <table>${P.order.map((id, i) => `<tr><td style="width:60px"><b>${C.ordinal(i + 1)}</b></td><td><select data-pl="${i}"><option value="">choose…</option>${list.map((e) => `<option value="${e.id}" ${e.id === id ? 'selected' : ''}>${esc(e.nick || e.name)} · ${esc(e.member_no || 'guest')}${e.place ? ` (now ${C.ordinal(e.place)})` : ' (no place now)'}</option>`).join('')}</select></td></tr>`).join('')}</table>
    ${dup ? '<div class="note bad" style="margin-top:8px">A player is chosen twice.</div>' : ''}
    <div class="row" style="margin-top:10px"><span class="sub">Approved by</span><select id="plappr" style="width:auto"><option value="">choose a supervisor…</option>${(S.data.approvers || []).map((a) => `<option ${P.by === a ? 'selected' : ''}>${esc(a)}</option>`).join('')}</select><button class="pri" data-act="pl-save" ${dup || !full || !P.by ? 'disabled' : ''}>Save these places</button><button data-act="pl-cancel">Cancel</button></div></div>`;
}
function payForm(e, bountyAmount) {
  const isB = bountyAmount != null;
  const pc = S.payCard && S.payCard.entry === e.id ? S.payCard : null;
  // No card: the Cage requests approval; an admin / master approves from their own login, then the prize can be paid.
  const rq = !isB && e.member_no && !S.payAppr ? (S.data.requests || []).find((r) => r.entry_id === e.id && r.kind === 'pay') : null;
  const rqOk = rq && rq.status === 'approved';
  const owner = S.role === 'master'; // the owner's own account needs no card, request or ID check
  const tkBox = isB ? '' : adoptBox(e), okId = owner || !!(pc && pc.ok) || rqOk || !!S.payAppr;
  const ready = okId && (isB || adoptReady(e));
  const reqBox = owner && !(pc && pc.ok) ? `<div class="note ok">✓ Owner account: pays without the member card · approved by you (${esc(S.user)})</div>`
    : e.member_no && !(pc && pc.ok)
    ? (rqOk ? `<div class="note ok">✓ Approved by <b>${esc(rq.decided_by)}</b>: pay ${C.peso(rq.amount)} in ${esc(rq.method)} without the card (${esc(rq.reason)})</div>`
      : rq ? `<div class="note warn">⏳ Waiting for a supervisor to approve: ${C.peso(rq.amount)} ${esc(rq.method)} · ${esc(rq.reason)} · asked by ${esc(rq.requested_by)}</div>`
      : `<div class="row" style="margin-bottom:8px"><span class="sub">No member card? Approved by</span><select id="payappr" style="width:auto"><option value="">choose the supervisor…</option>${(S.data.approvers || []).map((a) => `<option ${S.payAppr === a ? 'selected' : ''}>${esc(a)}</option>`).join('')}</select></div>`)
    : '';
  const idBox = e.member_no
    ? (pc && pc.ok ? `<div class="note ok">✓ Member card checked: ${esc(pc.name)} · #${esc(e.member_no)}</div>`
      : `<div class="tap" style="padding:12px;margin-bottom:8px"><div><b>Tap ${esc(nick(e))}'s member card now</b> to confirm it is ${isB ? 'them' : 'the winner'}. ${isB ? 'Bounties' : 'Prizes'} are paid only to the member.</div>${pc && !pc.ok ? `<div class="note bad" style="width:100%">${esc(pc.err)}</div>` : ''}</div>`)
    : `<div class="row" style="margin-bottom:8px"><span class="sub">Guest (no card) · ID checked by</span><select id="payappr" style="width:auto"><option value="">choose…</option>${(S.data.approvers || []).map((a) => `<option ${S.payAppr === a ? 'selected' : ''}>${esc(a)}</option>`).join('')}</select></div>`;
  return `${idBox}${reqBox}${tkBox}<div class="row"><span class="sub">Pay</span><div class="seg"><button data-act="paym" data-k="cash" class="${S.method !== 'chips' ? 'on' : ''}">Cash</button><button data-act="paym" data-k="chips" class="${S.method === 'chips' ? 'on' : ''}">Chips</button></div>
    ${isB ? `<b class="num" style="font-size:18px">${C.peso(bountyAmount)}</b>` : `<input id="payamt" type="number" value="${S.payAmt ?? e.due}" style="width:130px"><input id="paynote" placeholder="Reason if the amount is different (deal)" value="${esc(S.payNote)}" style="flex:1;min-width:200px">`}
    <button class="go" data-act="${isB ? 'paybounty-go' : 'pay-go'}" data-id="${e.id}" data-okid="${okId ? 1 : ''}" ${ready ? '' : 'disabled'}>Pay ${esc(nick(e))}${printMode() !== 'off' ? ' &amp; print receipt' : ''}</button><button data-act="payfor" data-id="">Cancel</button></div>`;
}

/* ---------------- tables ---------------- */
// Desktop floor view in the PPM style: tables on the left, the chosen table as an oval on the right, every table below.
// Drag a player onto any seat (an empty seat moves them, a taken seat swaps the two) or onto a table name (first free seat).
function tablesView() {
  const d = S.data, cfg = d.config;
  const act = d.entries.filter((e) => e.status === 'active');
  const open = cfg.tables.filter((t) => t.open);
  const map = new Map(cfg.tables.map((t) => [t.name, new Map()]));
  for (const e of act) if (map.has(e.tbl)) map.get(e.tbl).set(e.seat, e);
  if (!open.some((t) => t.name === S.selTable)) S.selTable = open[0] ? open[0].name : '';
  const mt = S.moveTo;
  const busted = d.entries.filter((e) => e.status === 'busted').sort((a, b) => (b.busted_at || 0) - (a.busted_at || 0));
  const sel = open.find((t) => t.name === S.selTable);
  const seat = (t, n, big) => {
    const e = map.get(t.name).get(n), drop = `data-drop-t="${esc(t.name)}" data-drop-s="${n}"`;
    if (!e) { const target = S.tile && !S.multi && !(mt && mt.balance); return `<button class="seat empty ${target ? 'target' : ''}" ${drop} ${target ? `data-act="move-here" data-t="${esc(t.name)}" data-s="${n}"` : ''}><div class="n">Seat ${n}</div>${target ? '<div class="p" style="color:#9fe3bd">Move here</div>' : big ? '<div class="p sub">empty</div>' : ''}</button>`; }
    const cls = S.picked.includes(e.id) ? 'picked' : S.tile === e.id ? 'sel' : '';
    return `<button class="seat ${cls}" draggable="${S.multi ? 'false' : 'true'}" data-drag="${e.id}" ${drop} data-act="tile" data-id="${e.id}"><div class="n">Seat ${n}${(() => { const t = C.extrasText(C.extrasByEntry(S.data.tx, S.data.entries).get(e.id), S.data.config.rebuy.label); return t ? ' · ' + esc(t) : ''; })()}</div><div class="p">${esc(nick(e))}</div><div class="m">${esc(e.member_no || 'guest')}${e.nationality ? ' · ' + esc(e.nationality) : ''}</div></button>`;
  };
  const oval = (t) => {
    const N = t.seats;
    return `<div class="oval-wrap"><div class="oval"><div class="felt"><div class="cond" style="font-size:34px;font-weight:700">${esc(t.name)}</div><div class="sub">${map.get(t.name).size} / ${N} players</div><div class="dealer">DEALER</div></div>
      ${Array.from({ length: N }, (_, i) => { const ang = (-90 + (i + 1) * 360 / (N + 1)) * Math.PI / 180; return `<div class="opos" style="left:${50 + 47 * Math.cos(ang)}%;top:${50 + 44 * Math.sin(ang)}%">${seat(t, i + 1, true)}</div>`; }).join('')}</div></div>`;
  };
  return `${championBox()}${adviceBox()}${nineNotes()}${infoAlerts()}${waitBox()}
    <div class="row" style="margin-bottom:12px"><label class="chk" style="margin:0"><input type="checkbox" data-act="multi" ${S.multi ? 'checked' : ''}> Several out in the same hand</label>
      ${S.multi ? `<span class="sub">Click each player who is out (${S.picked.length} chosen)</span><button class="bad" data-act="bust-multi" data-tie="1" ${S.picked.length > 1 ? '' : 'disabled'}>Out · share places (same hand)</button><button class="bad" data-act="bust-multi" data-tie="0" ${S.picked.length ? '' : 'disabled'}>Out in the order clicked</button>` : '<span class="sub">Click a player to bust or move. Drag a player onto a seat or a table name to move (onto a taken seat = swap).</span>'}
      ${cfg.h4h ? `<span class="pill out">HAND-FOR-HAND</span><button class="gold" data-act="hand">Hand finished · −${cfg.h4hMinutes} min</button>` : ''}<span class="sub" style="margin-left:auto">${act.length} playing${waitList().length ? ` · <b style="color:var(--gold)">${waitList().length} waiting</b>` : ''} · ${open.length} tables open</span></div>
    <div class="ppm"><aside class="tlist">${open.map((t) => { const n = map.get(t.name).size, src = mt && mt.balance && mt.from === t.name, dst = mt && mt.to === t.name;
        return `<button class="titem ${t.name === S.selTable ? 'on' : ''} ${src ? 'src' : ''} ${dst ? 'dst' : ''}" data-act="seltable" data-t="${esc(t.name)}" data-drop-t="${esc(t.name)}"><b>${esc(t.name)}</b><span class="num">${n} / ${t.seats}</span><div class="bar"><i style="width:${Math.round(n / t.seats * 100)}%"></i></div></button>`; }).join('')}
      <div class="sub mini" style="margin-top:8px">Open / close tables in Settings. New players fill the first table first; the last open table breaks first.</div></aside>
      <section>${sel ? oval(sel) : '<div class="sub">No open table.</div>'}</section></div>
    <h2 style="margin-top:22px">All tables</h2>
    <div class="tables">${open.map((t) => { const src = mt && mt.balance && mt.from === t.name, dst = mt && mt.to === t.name;
      return `<div class="tbl ${src ? 'src' : ''} ${dst ? 'dst' : ''}"><h3 data-drop-t="${esc(t.name)}">${esc(t.name)} <span style="display:flex;gap:12px;align-items:center">${readOnly() ? '' : `<button class="link" style="font-size:12px" data-act="tenseat" data-t="${esc(t.name)}" data-n="${t.seats === 10 ? 9 : 10}">${t.seats === 10 ? 'Back to 9 seats' : 'Play 10-handed'}</button>`}<span class="sub" style="font-family:'IBM Plex Sans';font-size:13px">${map.get(t.name).size} / ${t.seats}</span></span></h3><div class="seats">${Array.from({ length: t.seats }, (_, i) => seat(t, i + 1)).join('')}</div></div>`; }).join('')}</div>
    <h2 style="margin-top:22px">Out</h2><div class="card" style="padding:0;max-height:360px;overflow:auto"><table><tr><th>Place</th><th>Player</th><th>Level</th><th>Time</th><th></th></tr>
      ${busted.map((e, i) => `<tr><td>${e.place ? placeText(e) : '<span class="sub">during reg</span>'}</td><td>${esc(nick(e))} <span class="sub">${esc(e.member_no)}</span></td><td class="sub">${esc(e.busted_level)}</td><td class="sub num">${e.busted_at ? tm(e.busted_at) : ''}</td>
        <td class="r">${i < 6 && !e.paid_at ? `<button class="link" data-act="unbust" data-id="${e.id}">Undo (back in)</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="5" class="sub">Nobody is out yet.</td></tr>'}</table></div>
    ${tileSheet()}`;
}
// Floor alerts that are not table moves (chip race, add-on break, late reg, bubble, ITM).
const alertInput = () => ({ cfg: S.data.config, status: S.data.tourney.status, remaining: S.data.summary.remaining, paid: S.data.summary.payouts.places, advice: [], events: [], day: S.data.tourney.day, now: now() });
function infoAlerts() {
  const list = C.floorAlerts(alertInput(), clockNow());
  return list.map((a) => `<div class="note ${a.level === 'act' ? 'warn' : ''}"><b>${esc(a.title)}</b> · ${esc(a.text)}${a.kind === 'bubble' && !S.data.config.h4h ? ' <button class="gold" data-act="h4h">Start hand-for-hand</button>' : ''}${a.kind === 'itm' && S.data.config.h4h ? ' <button data-act="h4h">Turn hand-for-hand off</button>' : ''}</div>`).join('');
}
// Drag and drop between seats / tables.
document.addEventListener('dragstart', (e) => { const el = e.target.closest && e.target.closest('[data-drag]'); if (!el) return; S.drag = Number(el.dataset.drag); e.dataTransfer.setData('text/plain', el.dataset.drag); e.dataTransfer.effectAllowed = 'move'; });
document.addEventListener('dragover', (e) => { if (S.drag && e.target.closest && e.target.closest('[data-drop-t]')) { e.preventDefault(); e.target.closest('[data-drop-t]').classList.add('over'); } });
document.addEventListener('dragleave', (e) => { const el = e.target.closest && e.target.closest('[data-drop-t]'); if (el) el.classList.remove('over'); });
document.addEventListener('dragend', () => { S.drag = null; document.querySelectorAll('.over').forEach((x) => x.classList.remove('over')); });
document.addEventListener('drop', async (e) => {
  const el = e.target.closest && e.target.closest('[data-drop-t]');
  if (!el || !S.drag) return;
  e.preventDefault();
  const id = S.drag; S.drag = null;
  const me = S.data.entries.find((x) => x.id === id), t = el.dataset.dropT;
  const players = S.data.entries.filter((x) => x.status === 'active').map((x) => ({ id: x.id, table: x.tbl, seat: x.seat }));
  let s = Number(el.dataset.dropS);
  if (!s) { const tb = S.data.config.tables.find((x) => x.name === t); const free = Array.from({ length: tb.seats }, (_, i) => i + 1).filter((n) => !players.some((p) => p.table === t && p.seat === n)); if (!free.length) { toast(`${t} is full.`, true); render(); return; } s = free[0]; }
  if (me.tbl === t && me.seat === s) { render(); return; }
  const other = S.data.entries.find((x) => x.status === 'active' && x.tbl === t && x.seat === s);
  const moves = [{ id, table: t, seat: s }];
  if (other) { if (!confirm(`Swap ${nick(me)} (${me.tbl} #${me.seat}) and ${nick(other)} (${t} #${s})?`)) { render(); return; } moves.push({ id: other.id, table: me.tbl, seat: me.seat }); }
  await act('move', { moves, why: 'manual' }, other ? `${nick(me)} ⇄ ${nick(other)}` : `${nick(me)} → ${t} seat ${s}`);
});

// Bounty tournaments: who knocked the player out (players at the same table first).
function koSheet() {
  const k = S.ko, ents = S.data.entries, out = k.ids.map((id) => ents.find((e) => e.id === id));
  const act = ents.filter((e) => e.status === 'active' && !k.ids.includes(e.id)), same = act.filter((e) => e.tbl === out[0].tbl), other = act.filter((e) => e.tbl !== out[0].tbl);
  return `<div class="sheet"><b style="font-size:18px">${out.map((e) => esc(nick(e))).join(', ')} out — who knocked them out?</b>
    <div class="sub">Bounty ${C.peso(S.data.config.bounty.amount * out.length)} goes to that player (collect at the Cage with their card).</div>
    <div class="row" style="margin-top:10px">${same.map((e) => `<button class="gold" data-act="ko" data-by="${e.id}">${esc(nick(e))} <span class="sub">#${e.seat}</span></button>`).join('')}</div>
    ${other.length ? `<div class="row" style="margin-top:8px"><select id="koother" style="width:auto"><option value="">Other table…</option>${other.map((e) => `<option value="${e.id}">${esc(nick(e))} · ${esc(e.tbl)} #${e.seat}</option>`).join('')}</select><button data-act="ko-other">OK</button></div>` : ''}
    <div class="row" style="margin-top:10px"><button data-act="ko" data-by="">Not recorded</button><button data-act="ko-x">Cancel</button></div></div>`;
}
// One player left: Champion (finish the tournament) in place of Out.
const champion = () => C.championOf(S.data.entries, S.data.config, clockNow(), S.data.tourney.status);
const championBtn = (e) => (readOnly() ? '' : `<button class="gold big" data-act="champion" data-id="${e.id}">🏆 Champion · Finish tournament</button>`);
function championBox() {
  const e = champion(); if (!e) return '';
  return `<div class="note ok" style="display:flex;gap:14px;align-items:center;flex-wrap:wrap"><span style="flex:1;min-width:220px"><b style="font-size:18px">🏆 ${esc(nick(e))} is the last player left</b><br><span class="sub">Finish the tournament to make them the Champion. Then pay the prizes at Payouts / Cage.</span></span>${championBtn(e)}</div>`;
}
function tileSheet() {
  if (S.ko) return koSheet();
  if (!S.tile || S.multi) return '';
  const e = S.data.entries.find((x) => x.id === S.tile && x.status === 'active');
  if (!e) return '';
  const mt = S.moveTo;
  if (mt && mt.balance) { const mv = balanceMoves(mt, e), ents = new Map(S.data.entries.map((x) => [x.id, x]));
    return `<div class="sheet"><b>${mv.length > 1 ? `Split: ${esc(nick(e))} is big blind next — these ${mv.length} players move` : 'Balance: move'}</b>
    ${mv.map((m) => `<div style="padding:3px 0"><b>${esc(nick(ents.get(m.id)))}</b> <span class="sub">${esc(mt.from)} #${m.from}</span> → <b style="color:var(--gold)">${esc(m.table)} seat ${m.seat}</b></div>`).join('')}
    <div class="row" style="margin-top:10px"><button class="gold" data-act="balance-go" data-id="${e.id}">Move ${mv.length > 1 ? mv.length + ' players' : ''}</button><button data-act="tile-close">Cancel</button></div></div>`; }
  return `<div class="sheet"><div class="row" style="justify-content:space-between"><span><b style="font-size:18px">${esc(nick(e))}</b> <span class="sub">${esc(e.name)} ${esc(e.member_no)} · ${esc(e.tbl)} seat ${e.seat}${e.rebuys ? ` · ${e.rebuys} ${esc(S.data.config.rebuy.label.toLowerCase())}` : ''}</span></span><button class="link" data-act="tile-close">✕</button></div>
    ${S.data.tourney.status === 'finished' ? `<div class="sub" style="margin-top:10px">${e.place === 1 ? '🏆 Champion · ' : ''}The tournament is finished.</div></div>` : champion() ? `<div class="row" style="margin-top:10px">${championBtn(e)}<span class="sub">The last player left wins.</span></div></div>` : `<div class="row" style="margin-top:10px"><button class="bad big" data-act="bust" data-id="${e.id}">Out (busted)</button><span class="sub">or tap a free seat above to move ${esc(nick(e))} there.</span></div></div>`}`;
}

/* ---------------- players ---------------- */
function playersView() {
  const d = S.data, f = S.filter, q = S.q.trim().toLowerCase();
  let list = d.entries.filter((e) => e.status !== 'void');
  if (f === 'active') list = list.filter((e) => e.status === 'active' || e.status === 'waiting');
  if (f === 'out') list = list.filter((e) => e.status === 'busted');
  if (f === 'itm') list = list.filter((e) => e.place && e.place <= d.summary.payouts.places);
  if (q) list = list.filter((e) => [e.name, e.nick, e.member_no, e.nationality].join(' ').toLowerCase().includes(q));
  list.sort((a, b) => (a.place || 1e9) - (b.place || 1e9) || (a.status === 'waiting') - (b.status === 'waiting') || a.tbl.localeCompare(b.tbl) || a.seat - b.seat || a.id - b.id);
  return `<div class="row" style="margin-bottom:12px"><div class="seg">${[['active', 'Playing'], ['out', 'Out'], ['itm', 'In the money'], ['all', 'All']].map(([k, l]) => `<button data-act="filter" data-k="${k}" class="${f === k ? 'on' : ''}">${l}</button>`).join('')}</div>
    <input id="pq" placeholder="Search name / number" value="${esc(S.q)}" style="max-width:260px"><span class="sub" style="margin-left:auto">${list.length} shown</span></div>
    <div class="card" style="padding:0"><table><tr><th>Player</th><th>Member</th><th>Status</th><th>Seat</th><th class="r">${esc(plural(d.config.rebuy.label))}</th><th class="r">Add-ons</th><th>Place</th><th class="r">Prize</th><th></th></tr>
    ${list.map((e) => `<tr><td><b>${esc(nick(e))}</b><div class="sub">${esc(e.name)}</div></td><td>${e.member_no ? `<a href="#/member/${encodeURIComponent(e.member_no)}">${esc(e.member_no)}</a>` : '<span class="sub">guest</span>'} <span class="sub">${esc(e.nationality)}</span></td>
      <td>${e.status === 'active' && e.place === 1 && d.tourney.status === 'finished' ? '<span class="pill itm">🏆 Champion</span>' : e.status === 'active' ? '<span class="pill run">Playing</span>' : e.status === 'waiting' ? `<span class="pill setup">Waiting #${waitNo(e)}</span>` : `<span class="pill out">Out</span> <span class="sub">${esc(e.busted_level)}</span>`}</td><td>${e.status === 'active' ? `${esc(e.tbl)} #${e.seat}` : '<span class="sub">—</span>'}</td><td class="r">${e.rebuys || ''}</td><td class="r">${e.addons || ''}</td>
      <td>${e.place ? `<b>${placeText(e)}</b>` : ''}</td><td class="r num">${e.paid_at ? `<span class="pill run">Paid ${C.peso(e.prize)}</span>` : e.due ? C.peso(e.due) : ''}</td>
      <td class="r" style="white-space:nowrap">${e.status === 'busted' && !e.paid_at ? `<button class="link" data-act="unbust" data-id="${e.id}">Undo out</button> ` : ''}${e.status !== 'void' && !e.paid_at ? `<button class="link" data-act="link-open" data-id="${e.id}">${e.member_no ? 'Change member' : 'Link to member'}</button>` : ''}</td></tr>
      ${S.linkId === e.id ? `<tr><td colspan="9" style="background:rgba(212,175,55,.08)"><div class="row"><span><b>${e.member_no ? 'Wrong member? Move' : 'This guest is a member? Link'}</b> all of ${esc(baseNick(e))}'s entries in this tournament to member #</span><input id="lkno" placeholder="Member number" style="width:150px"><select id="lkappr" style="width:auto"><option value="">Approved by…</option>${(d.approvers || []).map((a) => `<option>${esc(a)}</option>`).join('')}</select><button class="gold" data-act="link-go" data-id="${e.id}">Save</button><button data-act="link-x">Cancel</button></div></td></tr>` : ''}`).join('') || '<tr><td colspan="9" class="sub">Nobody here.</td></tr>'}</table></div>`;
}

/* ---------------- payouts ---------------- */
function payoutsView() {
  const d = S.data, s = d.summary, cfg = d.config, rows = s.payouts.rows;
  const holders = new Map();
  for (const e of d.entries) if (e.place && e.status !== 'void') { const x = holders.get(e.place) || []; x.push(e); holders.set(e.place, x); }
  const live = d.tx.filter((x) => !x.voided);
  const part = (k) => live.filter((x) => x.kind === k).reduce((a, x) => a + x.contrib, 0);
  const pe = S.payEdit;
  const total = (pe || rows).reduce((a, r) => a + (Number(r.amount) || 0), 0);
  return `<div class="split"><div>
    <h2>Payouts · ${s.payouts.places} paid ${s.payouts.gtd ? '<span class="pill itm">guaranteed table</span>' : ''}${s.payouts.brokenGtd ? '<span class="pill run">guarantee passed · ITM split, guaranteed amounts kept</span>' : ''}${s.payouts.manual ? `<span class="pill itm">set by hand${cfg.payoutOverrideBy ? ' · approved by ' + esc(cfg.payoutOverrideBy.name) : ''}</span>` : ''}</h2>
    ${pe ? `<div class="card"><div class="sub">Type the amount for each place. A note can name a non-cash prize (e.g. "Main Event ticket"). The list stays fixed even if more players enter.</div>
        <table><tr><th>Place</th><th>Amount ₱</th><th>Note</th><th></th></tr>${pe.map((r, i) => `<tr><td>${C.ordinal(i + 1)}</td><td><input type="number" data-pe="${i}.amount" value="${r.amount}"></td><td><input data-pe="${i}.note" value="${esc(r.note || '')}"></td><td><button class="link" data-act="pe-del" data-i="${i}">✕</button></td></tr>`).join('')}</table>
        <div class="row" style="margin-top:8px"><button data-act="pe-add">+ Place</button><span class="sub">Total <b data-pe-total>${C.peso(total)}</b> · prize pool ${C.peso(s.pool)}</span></div>
        <div class="row" style="margin-top:10px"><span class="sub">Approved by</span><select id="peappr" style="width:auto"><option value="">choose a supervisor…</option>${(d.approvers || []).map((a) => `<option>${esc(a)}</option>`).join('')}</select><button class="pri" data-act="pe-save">Save this list</button><button data-act="pe-cancel">Cancel</button></div></div>`
    : `<div class="card" style="padding:0"><table><tr><th>Place</th><th class="r">%</th><th class="r">Prize</th><th>Player</th></tr>
      ${rows.map((r, i) => { const h = holders.get(i + 1) || []; return `<tr><td><b>${C.ordinal(i + 1)}</b></td><td class="r sub">${r.pct != null ? r.pct.toFixed(1) + '%' : ''}</td><td class="r num"><b>${esc(C.prizeText(r.amount, r.note))}</b></td>
        <td>${h.map((e) => `${esc(nick(e))}${e.place_to && e.place_to !== e.place ? ` <span class="sub">(${placeText(e)} same hand · ${C.peso(e.due)})</span>` : ''}${e.paid_at ? ` <span class="pill run">paid ${C.peso(e.prize)}</span>` : e.status === 'active' && d.tourney.status !== 'finished' ? ' <span class="sub">(playing)</span>' : ` <button class="link" data-act="payfor-go" data-id="${e.id}">Pay at cage</button>`}`).join(', ')}</td></tr>`; }).join('') || '<tr><td colspan="4" class="sub">No entries yet.</td></tr>'}</table></div>
      <div class="row" style="margin-top:10px"><button data-act="pe-start" ${readOnly() ? 'disabled' : ''}>Edit amounts by hand</button>${canPlaces() ? '<button data-act="pl-start">Correct places…</button>' : ''}${s.payouts.manual ? '<button data-act="pe-reset">Back to the ITM template</button>' : ''}</div>${S.placeEdit && canPlaces() ? placesForm() : ''}`}
  </div><div>
    <h2>Prize pool</h2><div class="card">
      <div class="row" style="justify-content:space-between"><span>Buy-ins (${s.buyins} × ${C.peso(cfg.buyin.contrib)})</span><b class="num">${C.peso(part('buyin'))}</b></div>
      <div class="row" style="justify-content:space-between"><span>${esc(plural(cfg.rebuy.label))} (${s.rebuys})</span><b class="num">${C.peso(part('rebuy'))}</b></div>
      <div class="row" style="justify-content:space-between"><span>Add-ons (${s.addons})</span><b class="num">${C.peso(part('addon'))}</b></div>
      <div class="row" style="justify-content:space-between;border-top:1px solid var(--line);padding-top:6px"><span>From players</span><b class="num">${C.peso(s.contributions)}</b></div>
      ${s.service ? `<div class="row" style="justify-content:space-between"><span>− Staff / Service fee ${cfg.prize.servicePct}%</span><b class="num">${C.peso(s.service)}</b></div>` : ''}
      ${s.leaderboard ? `<div class="row" style="justify-content:space-between"><span>− Tournament Leaderboard ${cfg.prize.leaderboardPct}%</span><b class="num">${C.peso(s.leaderboard)}</b></div>` : ''}
      ${cfg.prize.mode === 'guaranteed' ? `<div class="row" style="justify-content:space-between"><span>Guarantee</span><b class="num">${C.peso(cfg.prize.guarantee)}</b></div>` : ''}
      ${s.overlay ? `<div class="row" style="justify-content:space-between"><span>${s.overlay > 0 ? 'Overlay (house pays)' : 'Kept by the house'}</span><b class="num">${C.peso(Math.abs(s.overlay))}</b></div>` : ''}
      <div class="row" style="justify-content:space-between;border-top:1px solid var(--line);padding-top:6px"><span><b>Prize pool</b></span><b class="num" style="color:var(--gold);font-size:20px">${C.peso(s.pool)}</b></div>
      ${s.payouts.tickets ? `<div class="row" style="justify-content:space-between"><span>− Non-cash prizes</span><b class="num">${C.peso(s.payouts.tickets)}</b></div><div class="row" style="justify-content:space-between"><span>Cash to split</span><b class="num">${C.peso(s.payouts.cash)}</b></div>` : ''}
      <div class="row" style="justify-content:space-between"><span class="sub">Fees (house income)</span><span class="num">${C.peso(s.fees)}</span></div>
      <div class="row" style="justify-content:space-between"><span class="sub">Paid out so far</span><span class="num">${C.peso(s.paidOut)}</span></div></div>
    <h2>ITM template</h2><div class="card">
      <div class="sub">Paid places = (buy-ins + re-entries) × %. Add-ons do not count. Each place is rounded down to ${C.peso(cfg.prize.unit)}; the rest goes to 1st.</div>
      <div class="row" style="margin-top:8px">${C.ITM_TEMPLATES.map((t) => `<button data-act="itm" data-k="${t.id}" class="${cfg.itm.template === t.id ? 'pri' : ''}" ${readOnly() ? 'disabled' : ''}>${esc(t.name)}</button>`).join('')}</div>
      ${cfg.itm.template === 'custom' ? `<div class="row" style="margin-top:8px"><span class="sub">Places</span><input id="itmplaces" type="number" value="${cfg.itm.places || 1}" style="width:90px"><button data-act="itm-places">Save</button></div>` : ''}
      <table style="margin-top:10px"><tr><th>Entries</th>${[20, 40, 60, 80, 100, 150, 200].map((n) => `<th class="r">${n}</th>`).join('')}</tr><tr><td class="sub">Paid</td>${[20, 40, 60, 80, 100, 150, 200].map((n) => `<td class="r">${C.paidPlaces(n, cfg.itm)}</td>`).join('')}</tr></table></div>
  </div></div>`;
}

/* ---------------- settings ---------------- */
// Guaranteed tournaments: the payout table can be typed by hand; the system checks it as you type.
function gtdBox(c) {
  const rows = c.prize.gtdTable || [], chk = C.gtdCheck(c);
  const tk = C.ticketPrizes(c.prize, rows.length);
  const num = (path, v, extra = '') => `<input type="number" data-d="${path}" value="${esc(v)}" ${extra}>`;
  return `<div class="card" style="margin:12px 0;background:#0e1d31"><b>Guaranteed payouts (optional)</b>
    <div class="sub">Type the amount for each place, or fill it from the ITM template. Used while the prize pool is at the guarantee. When more money comes in, the ITM % decides the paid places; places past this table are paid first, then the rest is split by the ITM % — no place gets less than here.</div>
    ${rows.length ? `<table style="margin-top:8px"><tr><th>Place</th><th>Cash ₱</th><th>Note</th><th></th></tr>${rows.map((r, i) => `<tr><td>${C.ordinal(i + 1)}</td><td><input type="number" data-d="config.prize.gtdTable.${i}.amount" value="${r.amount}" data-live="gtd"></td><td><input data-d="config.prize.gtdTable.${i}.note" value="${esc(r.note)}" placeholder="${tk[i] ? esc(tk[i].note) : ''}"></td><td><button class="link" data-act="gtd-del" data-i="${i}">✕</button></td></tr>`).join('')}</table>` : ''}
    <div class="f2" style="margin-top:8px"><div><label>Guarantee broken: each added place at least ₱</label>${num('config.prize.addMin', c.prize.addMin || 0)}<div class="sub">The ITM % of the entries decides how many places are paid. Places past this table are paid first (higher places more), then the rest is split by the ITM %. 0 = the last guaranteed place's cash.</div></div><div></div></div>
    <div class="row" style="margin-top:8px"><button data-act="gtd-add">+ Place</button><button data-act="gtd-fill">Fill from ITM template</button>${rows.length ? '<button data-act="gtd-clear">Clear</button>' : ''}</div>
    <div id="gtdcheck">${gtdCheckHtml(chk)}</div></div>`;
}
// Non-cash prizes: a ticket for a tournament (picked from the list; value = its buy-in) or an item (name + value in pesos).
// Tournaments a prize ticket can be for: not finished, not this one, from this tournament's day on, never a Day 2.
const ticketEvents = () => (S.list ? S.list.tournaments : []).filter((t) => t.id !== S.tid && !t.test && t.status === 'setup' && t.price > 0 && t.day >= S.data.tourney.day && !/\bday\s*[2-9]\b/i.test(t.name)).sort((a, b) => a.day.localeCompare(b.day) || a.id - b.id);
function prizeBox(c) {
  if (!S.list && !S.listBusy) { S.listBusy = true; loadList().catch(() => {}).then(() => { S.listBusy = false; }); }
  const ev = ticketEvents();
  const what = (t, i) => {
    if (C.prizeKind(t) === 'item') return '<span class="pill">Item</span>';
    const known = !t.tourney_id || ev.some((x) => x.id === t.tourney_id);
    return `<select data-tkev="${i}" style="width:auto;max-width:330px"><option value="">Ticket · any tournament</option>${known ? '' : `<option value="${t.tourney_id}" selected>${esc(t.note || 'Tournament #' + t.tourney_id)}</option>`}${ev.map((x) => `<option value="${x.id}" ${x.id === t.tourney_id ? 'selected' : ''}>${esc(x.day.slice(5))} · ${esc(x.name)} · ${C.peso(x.price)}</option>`).join('')}</select>`;
  };
  return `<label>Non-cash prizes (taken off the prize pool before the cash split)</label>
    <div class="sub" style="margin-bottom:6px">Ticket: choose the tournament; the value is its buy-in and the ticket is valid for that tournament only. Item: a gadget or any other prize, with its value in pesos. Shown as "₱2,000 + name".</div>
    ${c.prize.tickets.map((t, i) => `<div class="row" style="margin-bottom:6px"><span class="sub">Places</span><input type="number" data-d="config.prize.tickets.${i}.from" value="${t.from}" style="width:64px"><span class="sub">to</span><input type="number" data-d="config.prize.tickets.${i}.to" value="${t.to}" style="width:64px">${what(t, i)}<span class="sub">each ₱</span><input type="number" data-d="config.prize.tickets.${i}.value" value="${t.value}" style="width:100px" ${t.tourney_id ? 'disabled title="The buy-in of the chosen tournament"' : ''}><input data-d="config.prize.tickets.${i}.note" value="${esc(t.note)}" placeholder="${C.prizeKind(t) === 'item' ? 'Name, e.g. AirPods Pro' : 'Name on the ticket'}" style="flex:1;min-width:180px"><button class="link" data-act="tk-del" data-i="${i}">✕</button></div>`).join('')}
    <div class="row"><button data-act="tk-add" data-k="ticket">+ Tournament ticket</button><button data-act="tk-add" data-k="item">+ Prize item</button></div>`;
}
function gtdCheckHtml(chk) {
  if (!chk) return '';
  return `<div style="margin-top:10px">${chk.errors.map((t) => `<div class="note bad" style="margin:4px 0">✗ ${esc(t)}</div>`).join('')}${chk.warnings.map((t) => `<div class="note warn" style="margin:4px 0">⚠ ${esc(t)}</div>`).join('')}${chk.ok.map((t) => `<div class="sub" style="margin:2px 0;color:#9fe3bd">✓ ${esc(t)}</div>`).join('')}</div>`;
}
function settingsView() {
  const d = S.data;
  if (!S.draft) { S.draft = { name: d.tourney.name, day: d.tourney.day, series_id: d.tourney.series_id || '', config: JSON.parse(JSON.stringify(d.config)) }; S.draftBase = JSON.stringify(S.draft); }
  const D = S.draft, c = D.config, L = c.levels;
  const num = (path, v, extra = '') => `<input type="number" data-d="${path}" value="${esc(v)}" ${extra}>`;
  const chk = (path, v, label) => `<label class="chk"><input type="checkbox" data-d="${path}" ${v ? 'checked' : ''}> ${label}</label>`;
  const seriesOpts = (S.list ? S.list.series : []).map((s) => `<option value="${s.id}" ${String(D.series_id) === String(s.id) ? 'selected' : ''}>${esc(s.name)}</option>`).join('');
  const tab = S.setTab || 'info';
  const SECTIONS = [['info', 'Tournament Info'], ['blinds', 'Blind Structure'], ['payout', 'Payout & ITM'], ['tables', 'Tables & Floor'], ['display', 'Display'], ['cancel', 'Cancel / Delete']];
  const body = {
    info: `
    <label>Name</label><input data-d="name" value="${esc(D.name)}">
    <div class="f3"><div><label>Day</label><input type="date" data-d="day" value="${esc(D.day)}"></div><div><label>Start time (Manila)</label><input type="time" data-d="config.startTime" value="${esc(c.startTime || '')}"></div><div><label>Series</label><select data-d="series_id"><option value="">— none —</option>${seriesOpts}</select></div></div>
    <div class="f2"><div><label>Minimum players to start (0 = no minimum)</label>${num('config.minPlayers', c.minPlayers || 0)}</div><div class="sub" style="padding-top:26px">Players can buy in before the start. The tournament starts only when someone presses <b>Start</b> on the Clock — with fewer players a supervisor must approve, or the tournament is cancelled and every buy-in refunded (Cancel / Delete).</div></div>
    <h2 style="margin-top:18px">Buy-in</h2><div class="sub" style="margin-top:-4px">The Buy-in / ${esc(c.rebuy.label || 'Re-Entry')} / Add-on amount goes to the prize pool; the Registration Fee is house income.</div><div class="f3"><div><label>Buy-in ₱</label>${num('config.buyin.contrib', c.buyin.contrib)}</div><div><label>Registration Fee ₱</label>${num('config.buyin.fee', c.buyin.fee)}</div><div><label>Chips</label>${num('config.buyin.stack', c.buyin.stack)}</div></div>
    <h2 style="margin-top:18px">Re-Buy / Re-Entry</h2>${chk('config.rebuy.enabled', c.rebuy.enabled, 'Allowed')}
    <div class="f2"><div><label>Type</label><select data-d="config.rebuy.mode"><option value="rebuy" ${c.rebuy.mode === 'rebuy' ? 'selected' : ''}>Re-Buy — the same entry comes back (same seat if free)</option><option value="reentry" ${c.rebuy.mode !== 'rebuy' ? 'selected' : ''}>Re-Entry — a new entry (2nd Entry …), new seat</option></select></div>
      <div>${chk('config.rebuy.double', c.rebuy.double, `Double ${esc(c.rebuy.label || 'Re-Buy')} allowed (2 × amount + one fee, 2 × chips)`)}${c.rebuy.double ? `<label>Fee on a Double ₱</label>${num('config.rebuy.doubleFee', c.rebuy.doubleFee ?? c.rebuy.fee)}` : ''}</div></div>
    <div class="f4"><div><label>Called</label><input data-d="config.rebuy.label" value="${esc(c.rebuy.label)}"></div><div><label>${esc(c.rebuy.label || 'Re-Entry')} ₱</label>${num('config.rebuy.contrib', c.rebuy.contrib)}</div><div><label>Registration Fee ₱</label>${num('config.rebuy.fee', c.rebuy.fee)}</div><div><label>Chips</label>${num('config.rebuy.stack', c.rebuy.stack)}</div></div>
    <div class="f2"><div><label>${esc(c.rebuy.label || 'Re-Entry')} discount % (0 = none; the prize pool gets the discounted amount, full chips)</label>${num('config.rebuy.promoPct', c.rebuy.promoPct || 0, 'min="0" max="100"')}</div><div><label>Discount name (cage button + receipt)</label><input data-d="config.rebuy.promoLabel" value="${esc(c.rebuy.promoLabel || '')}" placeholder="e.g. Christmas red + green"></div></div>
    <div class="f2"><div><label>Max per player (0 = no limit)</label>${num('config.rebuy.max', c.rebuy.max)}</div><div>${chk('config.rebuy.whileActive', c.rebuy.whileActive, 'Also while still playing (top-up)')}${chk('config.rebuy.sameSeat', c.rebuy.sameSeat, 'After busting, keep the same seat if free')}</div></div>
    <h2 style="margin-top:18px">Add-on</h2>${chk('config.addon.enabled', c.addon.enabled, 'Add-on allowed')}<div class="sub">${(() => { const i = C.addonBreak(c); return i < 0 ? 'No break after late registration: add a break, the add-on is sold only then.' : `Sold only during <b>${esc(C.itemLabel(c.levels, i))}</b>${i > 0 ? ` (after ${esc(C.itemLabel(c.levels, i - 1))})` : ''} — the break when late registration ends.`; })()}</div>
    <div class="f4"><div><label>Add-on ₱</label>${num('config.addon.contrib', c.addon.contrib)}</div><div><label>Registration Fee ₱</label>${num('config.addon.fee', c.addon.fee)}</div><div><label>Chips</label>${num('config.addon.stack', c.addon.stack)}</div><div><label>Max per entry</label>${num('config.addon.max', c.addon.max)}</div></div>
    <div class="f2"><div>${chk('config.addon.double', c.addon.double, 'Double Add-on allowed (2 × amount + the fee below, 2 × chips; counts as one add-on)')}</div>${c.addon.double ? `<div><label>Double Add-on amount ₱ (blank = 2 × Add-on)</label><input type="number" data-d="config.addon.doubleContrib" value="${c.addon.doubleContrib ?? ''}" placeholder="${c.addon.contrib * 2}"><label>Fee on a Double Add-on ₱ (e.g. 300 + 50 + 300 = 650)</label>${num('config.addon.doubleFee', c.addon.doubleFee ?? c.addon.fee)}</div>` : '<div></div>'}</div>
    <h2 style="margin-top:18px">Bounty</h2><div class="f2"><div><label>Bounty per entry ₱ (0 = no bounty)</label>${num('config.bounty.amount', (c.bounty || {}).amount || 0)}</div><div class="sub" style="padding-top:30px">Paid with every buy-in / rebuy, kept out of the prize pool. The player who knocks someone out collects it at the Cage with their card.</div></div>
    <h2 style="margin-top:18px">Late registration</h2><select data-d="config.lateRegIdx" data-num="1"><option value="-1" ${c.lateRegIdx === -1 ? 'selected' : ''}>No late registration (closes when the clock starts)</option>${L.map((l, i) => `<option value="${i}" ${c.lateRegIdx === i ? 'selected' : ''}>Until the end of ${esc(C.itemLabel(L, i))}${l.type === 'break' ? '' : ' · ' + esc(C.blindsText(l))}</option>`).join('')}</select>
    ${(() => { const sc = C.schedule(c, D.day); return sc ? `<div class="note">Planned: starts <b>${C.manilaHM(sc.start)}</b> · late registration closes at about <b>${C.manilaHM(sc.regEnd)}</b>. Before the clock starts, the Cage can only sell on ${esc(D.day)} and until that time.</div>` : `<div class="note warn">No start time: the Cage can sell all day on ${esc(D.day)}. Set the start time so registration stops after the planned late registration.</div>`; })()}
    ${chk('config.regClosed', c.regClosed, 'Registration closed now (manual)')}
`,
    blinds: `    <h2>Blind structure</h2>
      <div class="row" style="margin-bottom:8px"><label style="margin:0">BB ante</label><select data-d="config.anteMode" data-redraw="1" style="width:auto"><option value="bb" ${c.anteMode === 'bb' ? 'selected' : ''}>Same as the BB (fills in by itself)</option><option value="off" ${c.anteMode === 'off' ? 'selected' : ''}>Off · no BB ante</option><option value="manual" ${!['bb', 'off'].includes(c.anteMode) ? 'selected' : ''}>Type by hand</option></select></div>
      <table><tr><th></th><th>Type</th><th>SB</th><th>BB</th><th>BB ante</th><th>Min</th><th title="Chip race during this break, e.g. 25">Chip race</th><th></th></tr><tr><td class="sub mini" style="white-space:nowrap">Countdown</td><td colspan="4" class="sub">Before Level 1 · the TV shows STARTS IN, then Level 1 starts by itself. Start begins with it. 0 = none.</td><td><input type="number" min="0" max="120" step="0.5" data-d="config.preMinutes" value="${c.preMinutes || 0}" style="width:70px"></td><td></td><td></td></tr>${L.map((l, i) => `<tr class="lv-row"><td class="sub mini" style="white-space:nowrap">${esc(C.itemLabel(L, i))}</td><td><select data-lv="${i}.type" style="min-width:86px"><option value="level" ${l.type !== 'break' ? 'selected' : ''}>Level</option><option value="break" ${l.type === 'break' ? 'selected' : ''}>Break</option></select></td>
        ${l.type === 'break' ? '<td colspan="3" class="sub">Break</td>' : `<td><input type="number" min="0" step="100" data-lv="${i}.sb" value="${l.sb}" class="${(l.sb < 0 || l.sb % 100) ? 'bad-in' : ''}"></td><td><input type="number" min="0" step="100" data-lv="${i}.bb" value="${l.bb}" class="${(l.bb < 0 || l.bb % 100) ? 'bad-in' : ''}"></td><td>${c.anteMode === 'off' ? '<span class="sub">—</span>' : c.anteMode === 'bb' ? `<input type="number" value="${l.bb}" disabled title="Same as the BB">` : `<input type="number" min="0" step="100" data-lv="${i}.ante" value="${l.ante}" class="${(l.ante < 0 || l.ante % 100) ? 'bad-in' : ''}">`}</td>`}
        <td><input type="number" step="0.5" data-lv="${i}.minutes" value="${l.minutes}" style="width:70px"></td><td>${l.type === 'break' ? `<input data-lv="${i}.chipRace" value="${esc(l.chipRace || '')}" placeholder="e.g. 25" style="width:80px">` : ''}</td><td class="r" style="white-space:nowrap"><button class="link" data-act="lv-up" data-i="${i}">↑</button><button class="link" data-act="lv-down" data-i="${i}">↓</button><button class="link" data-act="lv-ins" data-i="${i}">+</button><button class="link" data-act="lv-del" data-i="${i}">✕</button></td></tr>`).join('')}</table>
      <div class="row" style="margin-top:8px"><button data-act="lv-add" data-k="level">+ Level</button><button data-act="lv-add" data-k="break">+ Break</button><button data-act="lv-mins">Set all level minutes…</button></div>
      <div class="sub" style="margin-top:8px">To replace the whole structure, edit the Blind Structure sheet of the Excel template and use ⬆ Upload Excel at the top.</div>`,
    payout: `    <h2>Prize pool</h2><div class="f3"><div><label>Mode</label><select data-d="config.prize.mode"><option value="normal" ${c.prize.mode === 'normal' ? 'selected' : ''}>From players</option><option value="guaranteed" ${c.prize.mode === 'guaranteed' ? 'selected' : ''}>Guaranteed</option><option value="manual" ${c.prize.mode === 'manual' ? 'selected' : ''}>Fixed amount</option></select></div>
      <div><label>Guarantee ₱</label>${num('config.prize.guarantee', c.prize.guarantee)}</div><div><label>Fixed amount ₱</label>${num('config.prize.manual', c.prize.manual)}</div></div>
    <div class="f3"><div><label>ITM template</label><select data-d="config.itm.template">${C.ITM_TEMPLATES.map((t) => `<option value="${t.id}" ${c.itm.template === t.id ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select></div><div><label>Fixed places (if fixed)</label>${num('config.itm.places', c.itm.places)}</div><div><label>Round each cash prize to</label><select data-d="config.prize.unit" data-num="1">${[1, 10, 50, 100, 500, 1000].map((u) => `<option value="${u}" ${c.prize.unit === u ? 'selected' : ''}>₱${u}</option>`).join('')}</select></div></div>
    <div class="f2"><div><label>Staff / Service fee % (0–10, off the prize pool)</label>${num('config.prize.servicePct', c.prize.servicePct, 'step="0.5" min="0" max="10"')}</div><div><label>Tournament Leaderboard % (0–3, off the prize pool)</label>${num('config.prize.leaderboardPct', c.prize.leaderboardPct, 'step="0.5" min="0" max="3"')}</div></div>
    <div class="sub" style="margin:8px 0">Paid places with this template — ${[20, 40, 60, 80, 100, 150].map((n) => `${n} entries → <b>${C.paidPlaces(n, c.itm)}</b>`).join(' · ')}</div>
    ${c.prize.mode === 'guaranteed' ? gtdBox(c) : ''}
    ${prizeBox(c)}
    <h2 style="margin-top:18px">Payout chart</h2><div class="sub">Percent of the cash prize pool, fixed and the same for every ITM template (the template only decides how many places are paid). Paid places = Buy-ins + Re-Entries × % (add-ons do not count). Guaranteed: once the guarantee is passed, no place gets less than its guaranteed amount, and a new place opens only when it can get at least the guaranteed minimum.</div>
    <table style="margin-top:6px">${Object.entries(C.PAYOUT_CHART).map(([n, l]) => `<tr><td class="sub" style="width:80px">${n} paid</td><td>${l.map((v) => v + '%').join(' · ')}</td></tr>`).join('')}</table>
    <div class="sub" style="margin-top:14px">Registration fees: PAGCOR 25% · CDC 5% (fixed, shown in the report).</div>
`,
    tables: `<h2>Tables</h2><div class="sub">Order = seating order: new players fill the <b>first</b> table, the next one starts when the tables in play are full; when every open seat is taken, buy-ins go on the waiting list. Breaking goes the other way: the <b>last</b> open table breaks first. Close a table only after its players moved.</div>
      <table><tr><th>Name</th><th>Seats</th><th>Open</th><th></th></tr>${c.tables.map((t, i) => `<tr><td><input data-tb="${i}.name" value="${esc(t.name)}" style="width:110px"></td><td><select data-tb="${i}.seats">${[6, 7, 8, 9, 10].map((n) => `<option ${t.seats === n ? 'selected' : ''}>${n}</option>`).join('')}</select></td><td><input type="checkbox" data-tb="${i}.open" ${t.open ? 'checked' : ''}></td>
        <td class="r"><button class="link" data-act="tb-up" data-i="${i}">↑</button><button class="link" data-act="tb-down" data-i="${i}">↓</button><button class="link" data-act="tb-del" data-i="${i}">✕</button></td></tr>`).join('')}</table>
      <button data-act="tb-add" style="margin-top:8px">+ Table</button>
      <div class="f3"><div><label>Balance when tables differ by</label>${num('config.balance.threshold', c.balance.threshold, 'min="2"')}</div><div><label>Final table at (players)</label>${num('config.balance.finalSize', c.balance.finalSize)}</div><div><label>Hand-for-hand: minutes off per hand</label>${num('config.h4hMinutes', c.h4hMinutes, 'step="0.5" min="0.5" max="10"')}</div><div><label>Final table</label><select data-d="config.balance.finalTable"><option value="">first open table</option>${c.tables.map((t) => `<option ${c.balance.finalTable === t.name ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select></div></div>`,
    display: `<h2>TV display</h2>    <label>TV subtitle</label><input data-d="config.subtitle" value="${esc(c.subtitle)}" placeholder="e.g. RE-ENTRY ₱100 + ADD-ON ₱200">
    <label>TV footer</label><input data-d="config.display.footer" value="${esc(c.display.footer)}" placeholder="e.g. Boost your chips, contact staff">
<div class="sub" style="margin-top:10px">Announcements and hand-for-hand are on the Clock tab. TV links: Open TV / Seats TV at the top.</div>`,
    cancel: `    <h2>Cancel / delete</h2>
      ${refundBox()}
      <div class="sub" style="margin-top:14px">Cancel without refunds: only when no money is recorded. Delete removes it completely (manager).</div>
      <div class="row" style="margin-top:8px"><button data-act="cancel-t">Cancel tournament</button>${isManager() ? '<button class="bad" data-act="delete-t">Delete tournament</button>' : ''}</div>`,
  }[tab];
  return `<div class="row" style="margin-bottom:12px"><button class="pri big" data-act="save" ${readOnly() ? 'disabled' : ''}>Save settings</button><button data-act="draft-reset">Undo changes</button>
    <label class="btn-file" style="margin:0"><input type="file" id="xlsxf" accept=".xlsx,.csv" hidden><span class="fakebtn">⬆ Upload Excel</span></label><a href="./everest-tournament-template.xlsx" download><button>⬇ Excel template</button></a>
    <span class="sub">Upload fills the form; check it, then press Save settings. Changes show on the TV right after saving.</span></div>${S.importNote ? `<div class="note ok">${S.importNote}</div>` : ''}
  <div class="setgrid"><aside class="setnav">${SECTIONS.map(([k, l]) => `<button class="${tab === k ? 'on' : ''}" data-act="settab" data-k="${k}">${l}</button>`).join('')}
    <div class="sub mini" style="margin-top:10px">All sections are saved together with <b>Save settings</b>. ⬆ Upload Excel fills every section found in the file.</div></aside>
    <div class="card">${body}</div></div>
  <div class="savebar" id="savebar">${saveBarHtml()}</div>`;
}
// Always-visible save bar at the bottom of Settings: shows whether there are unsaved changes.
const isDirty = () => !!S.draft && JSON.stringify(S.draft) !== S.draftBase;
function saveBarHtml() {
  const dirty = isDirty();
  return `<span class="state ${dirty ? 'dirty' : ''}">${dirty ? '● Unsaved changes' : '✓ All changes saved'}</span>
    <span class="sub">${dirty ? 'Nothing is used until you press Save — the TV, Cage and floor still use the saved settings.' : 'The TV, Cage and floor use these settings.'}</span>
    <button data-act="draft-reset" ${dirty ? '' : 'disabled'}>Undo changes</button><button class="go big" data-act="save" ${readOnly() || !dirty ? 'disabled' : ''}>💾 Save settings</button>`;
}
function updateSaveBar() { const b = $('savebar'); if (b) b.innerHTML = saveBarHtml(); }

/* ---------------- report ---------------- */
// Everyone who played, in the order they first bought in, with every buy-in / rebuy / add-on and its time.
// A tournament typed in from the paper sheet has no real times: the sheet order is kept and times are left out.
function roster() {
  const d = S.data, byEntry = new Map(d.entries.map((e) => [e.id, e]));
  const txs = d.tx.filter((x) => ['buyin', 'rebuy', 'addon'].includes(x.kind)).slice().sort((a, b) => a.at - b.at || a.id - b.id);
  const people = new Map();
  for (const x of txs) {
    const e = byEntry.get(x.entry_id); if (!e) continue;
    const key = e.member_id ? 'm' + e.member_id : 'g' + e.id;
    if (!people.has(key)) people.set(key, { e, tx: [], places: [] });
    people.get(key).tx.push(x);
  }
  for (const e of d.entries) { const p = people.get(e.member_id ? 'm' + e.member_id : 'g' + e.id); if (p && e.place) p.places.push(e); }
  const paper = txs.length > 0 && txs.every((x) => x.note === 'Paper sheet');
  return { paper, list: [...people.values()].map((p) => {
    const live = p.tx.filter((x) => !x.voided), n = (k) => live.filter((x) => x.kind === k).length;
    const best = p.places.sort((a, b) => a.place - b.place)[0];
    return { ...p, buyins: n('buyin'), rebuys: n('rebuy'), addons: n('addon'), spent: live.reduce((a, x) => a + x.amount, 0),
      place: best ? best.place : null, place_to: best ? best.place_to : null, prize: p.places.reduce((a, e) => a + (e.prize || 0), 0) };
  }) };
}
function rosterHtml() {
  const R = roster(), lbl = S.data.config.rebuy.label.toLowerCase();
  const cnt = (n, w) => `${n} ${n === 1 ? w : plural(w)}`;
  const how = (x) => x.method === 'free' ? 'free' : x.method === 'ticket' ? 'ticket ' + C.peso(x.ticket_value) : `${x.method} ${C.peso(x.amount)}${x.promo === 'feewaived' ? ' (fee waived)' : x.promo === 'special' ? ' (special price)' : x.promo === 'dress' ? ` (${x.note})` : ''}`;
  return `<h2>Players · ${R.list.length} · in buy-in order</h2>${R.paper ? '<div class="sub">Typed in from the paper sheet: listed in the sheet order, no times.</div>' : ''}
    <ol class="roster" style="margin:6px 0 0;padding-left:26px">${R.list.map((p) => `<li style="margin:6px 0"><b>${esc(p.e.nick || p.e.name)}</b>${p.e.nick && p.e.nick !== p.e.name ? ` <span class="sub">${esc(p.e.name)}</span>` : ''} · ${esc(p.e.member_no || 'guest')}${p.e.nationality ? ' · ' + esc(p.e.nationality) : ''}
      — ${cnt(p.buyins, 'buy-in')}${p.rebuys ? ' + ' + cnt(p.rebuys, lbl) : ''}${p.addons ? ' + ' + cnt(p.addons, 'add-on') : ''} · paid ${C.peso(p.spent)}${p.place ? ` · <b>${p.place_to && p.place_to !== p.place ? C.ordinal(p.place) + '–' + C.ordinal(p.place_to) : C.ordinal(p.place)}</b>${p.prize ? ' ' + C.peso(p.prize) : ''}` : ''}
      <ul style="margin:2px 0 0;padding-left:20px">${p.tx.map((x) => {
        const k = x.kind === 'rebuy' ? p.tx.filter((y) => y.kind === 'rebuy' && !y.voided && y.id <= x.id).length : 0;
        return `<li${x.voided ? ' style="text-decoration:line-through;opacity:.6"' : ''}>${R.paper ? '' : tm(x.at) + ' · '}${esc(KINDX(x))}${k ? ' ' + k : ''} · ${how(x)}${x.voided ? ' · cancelled' + (x.void_reason ? ': ' + esc(x.void_reason) : '') : ''}</li>`; }).join('')}</ul></li>`).join('') || '<li class="sub">Nobody yet.</li>'}</ol>`;
}
function reportHtml(R, forPrint) {
  const t = R.tournament, cfg = S.data.config;
  const kv = (k, v, b) => `<tr><td>${k}</td><td class="r num">${b ? '<b>' + v + '</b>' : v}</td></tr>`;
  const methods = Object.entries(R.byMethod).map(([k, m]) => `${({ cash: 'Cash', chips: 'Chips', ticket: 'Ticket', free: 'Free' })[k] || k}: ${m.count}${m.amount ? ' · ' + C.peso(m.amount) : ''}`).join(' &nbsp;·&nbsp; ');
  return `<h1 class="cond" style="margin:0">${esc(t.name)} — Tournament report</h1>
    <div class="sub">${esc(t.day)} · ${R.finished ? 'Finished' + (t.finished_at ? ' ' + new Date(t.finished_at * 1000).toLocaleString('en-GB') : '') : 'NOT FINISHED YET — numbers can still change'} · printed ${new Date().toLocaleString('en-GB')} by ${esc(S.user)}</div>
    <div class="grid g2" style="margin-top:14px"><div><h2>Entries</h2><table>
      ${kv('Players (different people)', R.players)}${kv('Total entries (buy-ins + ' + esc(cfg.rebuy.label.toLowerCase()) + 's)', R.entries, 1)}
      ${kv(`Buy-ins (${C.peso(cfg.buyin.contrib + cfg.buyin.fee)})`, `${R.buyin.count} · ${C.peso(R.buyin.collected)}`)}
      ${kv('— with fee waived', `${R.feeWaived.count} · −${C.peso(R.feeWaived.amount)}`)}
      ${kv('— special price', `${R.special.count} · −${C.peso(R.special.amount)}`)}
      ${kv('— paid with a ticket', `${R.tickets.count} · worth ${C.peso(R.tickets.value)}`)}
      ${kv(esc(plural(cfg.rebuy.label)), `${R.rebuy.count} · ${C.peso(R.rebuy.collected)}`)}
      ${kv('Add-ons', `${R.addon.count} · ${C.peso(R.addon.collected)}`)}
      ${kv('Paid with', methods || '—')}${R.voided ? kv('Cancelled records (not counted)', R.voided) : ''}
    </table></div><div><h2>Money</h2><table>
      ${kv('Collected (cash + chips)', C.peso(R.collected), 1)}${kv('Discounts given (fee waived + special)', C.peso(R.discounts))}${kv('Tickets used (value)', C.peso(R.tickets.value))}
      ${kv('Registration fees', C.peso(R.regFee.total), 1)}${kv(`— PAGCOR ${R.regFee.pagcorPct}%`, C.peso(R.regFee.pagcor))}${kv(`— CDC ${R.regFee.cdcPct}%`, C.peso(R.regFee.cdc))}${kv('— Everest (net)', C.peso(R.regFee.net))}
      ${kv('Prize money put in (players / tickets)', C.peso(R.contributions))}${R.service ? kv(`— Staff / Service fee ${R.servicePct}%`, C.peso(R.service)) : ''}${R.leaderboard ? kv(`— Tournament Leaderboard ${R.leaderboardPct}%`, C.peso(R.leaderboard)) : ''}
      ${R.overlay > 0 ? kv('Overlay paid by the house', C.peso(R.overlay)) : R.overlay < 0 ? kv('Prize pool kept by the house', C.peso(-R.overlay)) : ''}
      ${kv('Prize pool', C.peso(R.pool), 1)}${R.ticketPrizes ? kv('— non-cash prizes', C.peso(R.ticketPrizes)) + kv('— cash prizes', C.peso(R.pool - R.ticketPrizes)) : ''}${kv('Prizes paid', C.peso(R.paidOut))}${kv('Prizes not paid yet', C.peso(Math.max(0, R.itm.reduce((a, x) => a + (x.paid ? 0 : x.due), 0))))}
    </table></div></div>
    ${R.bounty.amount ? `<h2>Bounties · ${C.peso(R.bounty.amount)} each</h2><table>${kv('Bounty money collected', C.peso(R.bounty.collected))}${kv('Bounties paid', C.peso(R.bounty.paid))}${kv('Won but not collected yet', C.peso(R.bounty.unpaid))}${R.bounty.noEliminator ? kv('Players out with no eliminator recorded', R.bounty.noEliminator) : ''}
      ${R.bounty.winners.map((w) => `<tr><td>${esc(w.nick || w.name)} <span class="sub">${esc(w.member_no)}</span> · ${w.count} KO</td><td class="r num">${C.peso(w.amount)}${w.paid < w.amount ? ' (not collected ' + C.peso(w.amount - w.paid) + ')' : ' ✓'}</td></tr>`).join('')}</table>` : ''}
    <h2>In the money · ${R.paidPlaces} paid</h2><table><tr><th>Place</th><th>Player</th><th>Member</th><th>Nationality</th><th class="r">Prize</th><th class="r">Paid</th><th>How</th><th>Identity</th></tr>
      ${R.itm.map((x) => `<tr><td><b>${x.place_to && x.place_to !== x.place ? C.ordinal(x.place) + '–' + C.ordinal(x.place_to) : C.ordinal(x.place)}</b></td><td>${esc(x.nick || x.name)}<div class="sub">${esc(x.name)}</div></td><td>${esc(x.member_no || 'guest')}</td><td>${esc(x.nationality)}</td>
        <td class="r num">${C.peso(x.due)}${x.note ? ' + ' + esc(x.note) : ''}</td><td class="r num">${x.paid_at ? C.peso(x.paid) : '<b>NOT PAID</b>'}</td><td>${x.paid_at ? esc(x.method) + ' · ' + tm(x.paid_at) : ''}${x.deal ? '<div class="sub">' + esc(x.deal) + '</div>' : ''}</td><td>${x.paid_at ? (x.card ? 'Member card ✓' : x.approved_by ? 'ID checked by ' + esc(x.approved_by) : '') : ''}</td></tr>`).join('') || '<tr><td colspan="8" class="sub">Nobody in the money yet.</td></tr>'}</table>
    <h2>Fee waived, special prices and tickets</h2><table><tr><th>Time</th><th>Player</th><th>What</th><th>Type</th><th class="r">List</th><th class="r">Paid</th><th>Reason</th><th>Approved by</th></tr>
      ${[...R.promos, ...R.ticketList].sort((a, b) => a.at - b.at).map((x) => `<tr><td>${tm(x.at)}</td><td>${esc(x.nick || x.name)} <span class="sub">${esc(x.member_no)}</span></td><td>${esc(KINDX(x))}</td><td>${x.method === 'ticket' ? 'Ticket' : x.promo === 'feewaived' ? 'Fee waived' : x.promo === 'dress' ? esc(x.note) : 'Special price'}</td><td class="r num">${C.peso(x.list_price)}</td><td class="r num">${C.peso(x.amount)}</td><td>${esc(x.note)}</td><td>${esc(x.approved_by)}</td></tr>`).join('') || '<tr><td colspan="8" class="sub">None.</td></tr>'}</table>
    ${rosterHtml()}
    ${forPrint ? '<div style="margin-top:28px;display:flex;gap:40px"><div style="flex:1;border-top:1px solid #000;padding-top:4px">Tournament director</div><div style="flex:1;border-top:1px solid #000;padding-top:4px">Cage</div><div style="flex:1;border-top:1px solid #000;padding-top:4px">Manager</div></div>' : ''}`;
}
function reportView() {
  const R = C.buildReport(S.data);
  return `<div class="row" style="margin-bottom:12px"><button class="pri" data-act="report-print">Print report (A4)</button><button data-act="report-csv">Download CSV</button>${R.finished ? '' : '<span class="pill setup">Live — the tournament is not finished</span>'}</div>
    <div class="card">${reportHtml(R)}</div>`;
}
function reportPrint() {
  const R = C.buildReport(S.data);
  const w = window.open('', '_blank');
  if (!w) { toast('Allow pop-ups to print the report.', true); return; }
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(R.tournament.name)} report</title><style>
    body{font:12px/1.4 Arial,Helvetica,sans-serif;color:#000;margin:14mm}h1{font-size:20px}h2{font-size:13px;margin:16px 0 6px;text-transform:uppercase;letter-spacing:.05em}
    table{width:100%;border-collapse:collapse}td,th{border-bottom:1px solid #bbb;padding:4px 6px;text-align:left;vertical-align:top}th{font-weight:600;color:#444}.r{text-align:right}.sub{color:#555;font-size:11px}
    .grid{display:grid;grid-template-columns:1fr 1fr;gap:18px}.num{white-space:nowrap}@page{size:A4;margin:0}</style></head><body>${reportHtml(R, true)}</body></html>`);
  w.document.close(); w.focus(); setTimeout(() => w.print(), 300);
}
function reportCsv() {
  const R = C.buildReport(S.data), cfg = S.data.config, rows = [];
  const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  rows.push(['Tournament', R.tournament.name], ['Day', R.tournament.day], ['Status', R.tournament.status], [], ['Players', R.players], ['Total entries', R.entries],
    ['Buy-ins', R.buyin.count, R.buyin.collected], ['Fee waived', R.feeWaived.count, R.feeWaived.amount], ['Special price', R.special.count, R.special.amount], ['Tickets', R.tickets.count, R.tickets.value],
    [plural(cfg.rebuy.label), R.rebuy.count, R.rebuy.collected], ['Add-ons', R.addon.count, R.addon.collected], ['Collected', '', R.collected], ['Registration fees', '', R.regFee.total], ['PAGCOR ' + R.regFee.pagcorPct + '%', '', R.regFee.pagcor], ['CDC ' + R.regFee.cdcPct + '%', '', R.regFee.cdc], ['Everest net fee', '', R.regFee.net],
    ['Prize money put in', '', R.contributions], ['Staff / Service fee ' + R.servicePct + '%', '', R.service], ['Leaderboard ' + R.leaderboardPct + '%', '', R.leaderboard], ['Non-cash prizes', '', R.ticketPrizes], ['Prize pool', '', R.pool], ['Overlay', '', R.overlay], ['Prizes paid', '', R.paidOut], [],
    ['Place', 'To', 'Name', 'Nickname', 'Member', 'Nationality', 'Prize', 'Paid', 'Method', 'Identity']);
  for (const x of R.itm) rows.push([x.place, x.place_to || '', x.name, x.nick, x.member_no, x.nationality, x.due, x.paid_at ? x.paid : '', x.method, x.card ? 'member card' : x.approved_by]);
  rows.push([], ['Time', 'Name', 'Member', 'What', 'Type', 'List price', 'Paid', 'Ticket value', 'Reason', 'Approved by']);
  for (const x of [...R.promos, ...R.ticketList]) rows.push([new Date(x.at * 1000).toLocaleString('en-GB'), x.name, x.member_no, KINDX(x), x.method === 'ticket' ? 'Ticket' : x.promo, x.list_price, x.amount, x.ticket_value, x.note, x.approved_by]);
  const RO = roster();
  rows.push([], ['#', 'Name', 'Nickname', 'Member', 'Nationality', 'Buy-ins', plural(cfg.rebuy.label), 'Add-ons', 'Paid', 'Place', 'Prize'], ...RO.list.map((p, i) => [i + 1, p.e.name, p.e.nick, p.e.member_no || 'guest', p.e.nationality, p.buyins, p.rebuys, p.addons, p.spent, p.place || '', p.prize || '']));
  rows.push([], ['#', 'Name', 'Member', 'Time', 'What', 'Method', 'Paid', 'Cancelled']);
  RO.list.forEach((p, i) => p.tx.forEach((x) => rows.push([i + 1, p.e.nick || p.e.name, p.e.member_no || 'guest', RO.paper ? '' : new Date(x.at * 1000).toLocaleString('en-GB'), KINDX(x), x.method, x.amount, x.voided ? 'yes' : ''])));
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['\ufeff' + rows.map((r) => r.map(q).join(',')).join('\n')], { type: 'text/csv' }));
  a.download = `${R.tournament.day} ${R.tournament.name} report.csv`; a.click();
}

/* ---------------- Excel upload ---------------- */
async function readImport(file, base) {
  if (/\.csv$/i.test(file.name)) { const levels = C.parseLevels(await file.text()); return { config: C.cleanConfig({ ...base, levels }), name: null, day: null, changed: [`Blind structure: ${levels.length} rows (CSV)`] }; }
  return C.importWorkbook(await readWorkbook(file), base);
}
async function importFile(file) {
  try {
    const D = S.draft, r = await readImport(file, D.config);
    const act = S.data.entries.filter((e) => e.status === 'active');
    const lost = act.filter((e) => !r.config.tables.some((t) => t.name === e.tbl && t.open && e.seat <= t.seats));
    if (!confirm(`Use ${file.name}?\n\n${r.changed.join('\n')}${r.name ? '\nName: ' + r.name : ''}${lost.length ? `\n\nWarning: ${lost.length} players sit at tables that are closed or missing in the file — move them first or Save will refuse.` : ''}`)) return;
    D.config = r.config; if (r.name) D.name = r.name; if (r.day) D.day = r.day;
    S.importNote = `Read from <b>${esc(file.name)}</b>: ${r.changed.map(esc).join(' · ')}. Late registration until ${esc(C.lateRegText(r.config.levels, r.config.lateRegIdx))}. <b>Press Save settings to use it.</b>`;
    render();
  } catch (x) { toast(x.message, true); }
}

/* ---------------- log ---------------- */
function logView() {
  return `<div class="card">${S.data.events.map(evRow).join('') || '<div class="sub">Nothing yet.</div>'}</div>`;
}

/* ---------------- leaderboard & member ---------------- */
async function loadLb(id) { try { S.lb = await api('/tournament/leaderboard?series=' + id); } catch (e) { S.lb = { error: e.message }; } render(); }
function lbView() {
  const L = S.list, id = S.route.id;
  const pick = `<select id="lbsel" style="max-width:340px"><option value="">Choose a series…</option>${(L ? L.series : []).map((s) => `<option value="${s.id}" ${s.id === id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select>`;
  if (!id) return `<h2>Leaderboard</h2>${pick}<div class="sub" style="margin-top:8px">Series are created on the tournaments page.</div>`;
  const b = S.lb;
  if (!b) return `<h2>Leaderboard</h2>${pick}<div class="sub">Loading…</div>`;
  if (b.error) return `<h2>Leaderboard</h2>${pick}<div class="note bad">${esc(b.error)}</div>`;
  const p = b.series.points;
  return `<div class="row"><h2 style="margin:0">${esc(b.series.name)}</h2>${pick}<span class="sub">${esc(b.series.from_day)} → ${esc(b.series.to_day)} · ${p.type === 'table' ? 'fixed points by place' : `${p.mult} × √entries ÷ √place`}${p.itmOnly ? ' · paid places only' : ''} · ${b.tournaments.length} tournaments</span></div>
    <div class="card" style="padding:0;margin-top:12px"><table><tr><th>#</th><th>Player</th><th class="r">Points</th><th class="r">Played</th><th class="r">Entries</th><th class="r">ITM</th><th class="r">Wins</th><th class="r">Best</th><th class="r">Won ₱</th></tr>
    ${b.rows.map((r, i) => `<tr><td><b>${i + 1}</b></td><td><a href="#/member/${encodeURIComponent(r.member_no)}"><b>${esc(r.nick || r.name)}</b></a> <span class="sub">${esc(r.member_no)} · ${esc(r.nationality)}</span></td><td class="r num"><b style="color:var(--gold)">${r.points}</b></td><td class="r">${r.played}</td><td class="r">${r.entries}</td><td class="r">${r.itm}</td><td class="r">${r.wins}</td><td class="r">${r.best ? C.ordinal(r.best) : ''}</td><td class="r num">${C.peso(r.prize)}</td></tr>`).join('') || '<tr><td colspan="9" class="sub">No finished tournaments in this series yet.</td></tr>'}</table></div>
    <h2>Tournaments in this series</h2><div class="card">${b.tournaments.map((t) => `<div><a href="#/t/${t.id}/payouts">${esc(t.day)} · ${esc(t.name)}</a> <span class="sub">${t.entries} entries · ${C.peso(t.pool)} · ${esc(t.status)}</span></div>`).join('') || '<span class="sub">None.</span>'}</div>`;
}
async function loadMember(no) { try { S.member = await api('/tournament/member/' + encodeURIComponent(no)); } catch (e) { S.member = { error: e.message }; } render(); }
function memberView() {
  const m = S.member, no = S.route.no;
  const box = `<div class="row"><input id="mlq" placeholder="Member number or name" value="${esc(S.q)}" style="max-width:320px"><div class="sugg" id="mlsugg" style="flex-direction:row;flex-wrap:wrap">${S.search.map((x, i) => `<button data-act="mlpick" data-i="${i}">#${esc(x.member_no)} ${esc(x.nickname || x.name)}</button>`).join('')}</div></div>`;
  if (!no) return `<h2>Player results</h2>${box}`;
  if (!m) return `<h2>Player results</h2>${box}<div class="sub">Loading…</div>`;
  if (m.error) return `<h2>Player results</h2>${box}<div class="note bad">${esc(m.error)}</div>`;
  const t = m.totals;
  return `<h2>Player results</h2>${box}<div class="card" style="margin-top:12px"><div class="cond" style="font-size:30px;font-weight:700">${esc(m.member.nickname || m.member.name)}</div><div class="sub">${esc(m.member.name)} · #${esc(m.member.member_no)} · ${esc(m.member.nationality)}</div>
    <div class="grid g4" style="margin-top:10px"><div class="stat"><span>Tournaments</span><b>${t.played}</b></div><div class="stat"><span>In the money</span><b>${t.itm}</b></div><div class="stat"><span>Wins</span><b>${t.wins}</b></div><div class="stat"><span>Won</span><b>${C.peso(t.prize)}</b></div><div class="stat"><span>Spent</span><b>${C.peso(t.spent)}</b></div></div></div>
    <div class="card" style="padding:0;margin-top:12px"><table><tr><th>Day</th><th>Tournament</th><th>Series</th><th class="r">Field</th><th class="r">Entries</th><th>Place</th><th class="r">Prize</th><th class="r">Points</th></tr>
    ${m.results.map((r) => `<tr><td class="num">${esc(r.day)}</td><td><a href="#/t/${r.id}/payouts">${esc(r.name)}</a>${r.status !== 'finished' ? ` <span class="pill run">${esc(r.status)}</span>` : ''}</td><td class="sub">${esc(r.series)}</td><td class="r">${r.field}</td><td class="r">${r.entries}${r.addons ? ` +${r.addons}A` : ''}</td>
      <td>${r.place ? `<b>${r.place_to && r.place_to !== r.place ? C.ordinal(r.place) + '–' + C.ordinal(r.place_to) : C.ordinal(r.place)}</b>${r.place <= r.paid_places ? ' <span class="pill itm">ITM</span>' : ''}` : '<span class="sub">—</span>'}</td><td class="r num">${r.prize ? C.peso(r.prize) : ''}</td><td class="r">${r.points || ''}</td></tr>`).join('') || '<tr><td colspan="8" class="sub">No tournaments yet.</td></tr>'}</table></div>`;
}


/* ---------------- paper sheet ---------------- */
// A tournament run on paper, typed in afterwards. Registration fee: once per player, on the first rebuy.
const paperRow = () => ({ member_no: '', label: '', guest_name: '', rebuys: 0, addons: 0, place: '', prize: '' });
function paperBlank() {
  return { tourney_id: '', name: '', day: S.list ? S.list.today : '', series_id: '', guarantee: 10000, buyin: 0, rebuy: 300, rebuyFee: 50, addon: 300, paperTotal: '', note: '',
    rows: Array.from({ length: 10 }, paperRow), search: { i: -1, list: [] }, busy: false };
}
function paperTotals(P) {
  const rows = P.rows.filter((r) => r.member_no || r.guest_name);
  const n = (v) => Math.max(0, Math.floor(Number(v) || 0));
  const rebuys = rows.reduce((a, r) => a + n(r.rebuys), 0), addons = rows.reduce((a, r) => a + n(r.addons), 0);
  const fees = rows.filter((r) => n(r.rebuys)).length * n(P.rebuyFee);
  const pool = rows.length * n(P.buyin) + rebuys * n(P.rebuy) + addons * n(P.addon);
  return { players: rows.length, rebuys, addons, fees, pool, collected: pool + fees, prizes: rows.reduce((a, r) => a + n(r.prize), 0) };
}
function paperView() {
  if (!isManager()) return '<div class="note warn">Only a manager can type in a paper sheet.</div>';
  const P = S.paper || (S.paper = paperBlank()), L = S.list;
  const T = paperTotals(P), n = (v) => Math.floor(Number(v) || 0);
  const empty = L ? L.tournaments.filter((t) => t.status === 'setup' && t.entries === 0) : [];
  const diff = P.paperTotal !== '' ? T.collected - n(P.paperTotal) : null;
  const rowHtml = (r, i) => `<tr><td class="sub">${i + 1}</td>
    <td style="min-width:240px">${r.member_no ? `<b>#${esc(r.member_no)}</b> ${esc(r.label)} <button class="link" data-act="pp-clear" data-i="${i}">change</button>` : r.guest_name ? `${esc(r.guest_name)} <span class="pill">guest</span> <button class="link" data-act="pp-clear" data-i="${i}">change</button>`
      : `<input id="ppq${i}" data-ppq="${i}" placeholder="Member no. or name" autocomplete="off"><div class="sugg" id="ppsugg${i}">${P.search.i === i ? paperSugg(i) : ''}</div>`}</td>
    <td><input data-pp="${i}.rebuys" type="number" min="0" value="${esc(r.rebuys)}" style="width:70px"></td>
    <td><input data-pp="${i}.addons" type="number" min="0" value="${esc(r.addons)}" style="width:70px"></td>
    <td class="r num">${r.member_no || r.guest_name ? C.peso(n(P.buyin) + n(r.rebuys) * n(P.rebuy) + (n(r.rebuys) ? n(P.rebuyFee) : 0) + n(r.addons) * n(P.addon)) : ''}</td>
    <td><input data-pp="${i}.place" type="number" min="1" value="${esc(r.place)}" style="width:64px" placeholder="—"></td>
    <td><input data-pp="${i}.prize" type="number" min="0" value="${esc(r.prize)}" style="width:100px" placeholder="—"></td>
    <td><button class="link" data-act="pp-del" data-i="${i}" title="Remove row">✕</button></td></tr>`;
  return `<h2>Type in a paper sheet</h2>
    <div class="note">The cash was already handled that day, so nothing is added to the cage books. The tournament is saved as finished: places and prizes go into each member's results (Admin → Member) and the leaderboard.</div>
    <div class="card" style="margin-top:12px"><div class="grid g4">
      <div><label>Tournament</label><select data-ppf="tourney_id"><option value="">— new tournament —</option>${empty.map((t) => `<option value="${t.id}" ${String(t.id) === String(P.tourney_id) ? 'selected' : ''}>${esc(t.day)} · ${esc(t.name)} (empty, not started)</option>`).join('')}</select></div>
      ${P.tourney_id ? '<div class="sub" style="align-self:end">Name, day, series and structure come from that tournament.</div>' : `<div><label>Name</label><input data-ppf="name" value="${esc(P.name)}" placeholder="e.g. Christmas Freeroll 10K"></div>
      <div><label>Day</label><input data-ppf="day" type="date" value="${esc(P.day)}"></div>
      <div><label>Series</label><select data-ppf="series_id"><option value="">— none —</option>${(L ? L.series : []).filter((x) => x.active).map((x) => `<option value="${x.id}" ${String(x.id) === String(P.series_id) ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></div>`}
      <div><label>Guarantee (₱, 0 = none)</label><input data-ppf="guarantee" type="number" min="0" value="${esc(P.guarantee)}"></div>
      <div><label>Buy-in (₱, 0 = free)</label><input data-ppf="buyin" type="number" min="0" value="${esc(P.buyin)}"></div>
      <div><label>Rebuy (₱)</label><input data-ppf="rebuy" type="number" min="0" value="${esc(P.rebuy)}"></div>
      <div><label>Registration fee (₱, once, on the first rebuy)</label><input data-ppf="rebuyFee" type="number" min="0" value="${esc(P.rebuyFee)}"></div>
      <div><label>Add-on (₱)</label><input data-ppf="addon" type="number" min="0" value="${esc(P.addon)}"></div>
      <div><label>Paper total collected (₱, to check)</label><input data-ppf="paperTotal" type="number" min="0" value="${esc(P.paperTotal)}" placeholder="e.g. 11600"></div>
    </div></div>
    <div class="card" style="padding:0;margin-top:12px"><table><tr><th>#</th><th>Player</th><th>Rebuys</th><th>Add-ons</th><th class="r">Paid</th><th>Place</th><th>Prize ₱</th><th></th></tr>
      ${P.rows.map(rowHtml).join('')}</table>
      <div style="padding:10px"><button data-act="pp-add">+ Row</button></div></div>
    <div class="card" style="margin-top:12px"><div class="grid g4">
      <div class="stat"><span>Players</span><b>${T.players}</b></div><div class="stat"><span>Rebuys · Add-ons</span><b>${T.rebuys} · ${T.addons}</b></div>
      <div class="stat"><span>Collected</span><b>${C.peso(T.collected)}</b></div><div class="stat"><span>Registration fees</span><b>${C.peso(T.fees)}</b></div>
      <div class="stat"><span>Prize pool</span><b>${C.peso(T.pool)}</b></div><div class="stat"><span>Prizes paid</span><b>${C.peso(T.prizes)}</b></div></div>
      ${diff === null ? '' : diff === 0 ? '<div class="note" style="margin-top:8px">✓ Matches the paper total.</div>' : `<div class="note warn" style="margin-top:8px">Paper total ${C.peso(n(P.paperTotal))}, rows add up to ${C.peso(T.collected)} (${diff > 0 ? '+' : '−'}${C.peso(Math.abs(diff))}). Check the rows.</div>`}
      ${T.prizes && T.prizes !== T.pool ? `<div class="sub" style="margin-top:6px">Prizes paid differ from the prize pool by ${C.peso(T.pool - T.prizes)}.</div>` : ''}
      <label style="margin-top:8px">Note (optional)</label><input data-ppf="note" value="${esc(P.note)}" maxlength="200" placeholder="e.g. paper sheet signed by …">
      <button class="pri" style="margin-top:12px" data-act="pp-save" ${P.busy ? 'disabled' : ''}>Save as finished tournament</button></div>`;
}
const paperSugg = (i) => S.paper.search.list.map((x, k) => `<button data-act="pp-pick" data-i="${i}" data-k="${k}"><b>#${esc(x.member_no)}</b> ${esc(x.nickname || x.name)} <span class="sub">${esc(x.name)} · ${esc(x.nationality || '')}</span></button>`).join('')
  + (S.paper.rows[i] ? `<button data-act="pp-guest" data-i="${i}" class="sub">Not a member: save as guest</button>` : '');
async function paperSave() {
  const P = S.paper, n = (v) => Math.floor(Number(v) || 0);
  const rows = P.rows.filter((r) => r.member_no || r.guest_name);
  const T = paperTotals(P);
  if (!rows.length) { toast('Add the players.', true); return; }
  if (P.paperTotal !== '' && T.collected !== n(P.paperTotal) && !confirm(`The rows add up to ${C.peso(T.collected)}, the paper says ${C.peso(n(P.paperTotal))}. Save anyway?`)) return;
  if (!confirm(`Save ${P.tourney_id ? 'into the chosen tournament' : `"${P.name}" (${P.day})`} as finished?\n${T.players} players · ${T.rebuys} rebuys · ${T.addons} add-ons · prizes ${C.peso(T.prizes)}\nNothing is added to the cage books.`)) return;
  P.busy = true; render();
  try {
    const r = await api('/tournament/paper', 'POST', { tourney_id: P.tourney_id || null, name: P.name, day: P.day, series_id: P.series_id || null, guarantee: n(P.guarantee), note: P.note,
      buyin: { contrib: n(P.buyin), fee: 0 }, rebuy: { contrib: n(P.rebuy), fee: n(P.rebuyFee) }, addon: { contrib: n(P.addon), fee: 0 }, fee_once: true,
      players: rows.map((x) => ({ member_no: x.member_no, guest_name: x.member_no ? '' : x.guest_name, rebuys: n(x.rebuys), addons: n(x.addons), place: n(x.place) || null, prize: n(x.prize) })) });
    S.paper = null; toast('Saved'); location.hash = `#/t/${r.id}/report`;
  } catch (x) { P.busy = false; render(); toast(x.message, true); }
}

/* ---------------- live clock ---------------- */
function tick() {
  if (!S.data || S.route.page !== 't') return;
  const L = levels(); if (!L.length) return;
  const at = clockNow(), it = L[at.idx], nx = L[at.idx + 1], reg = regInfo(at);
  const set = (k, v) => document.querySelectorAll(`[data-clk="${k}"]`).forEach((el) => { if (el.textContent !== v) el.textContent = v; });
  set('label', C.clockLabel(L, at).toUpperCase());
  set('blinds', at.pre ? `Level 1 · ${C.blindsText(it)}` : it.type === 'break' ? 'BREAK' : `${C.fmt(it.sb)} / ${C.fmt(it.bb)}${it.ante ? ' · ante ' + C.fmt(it.ante) : ''}`);
  set('time', C.mmss(at.remaining));
  set('next', at.pre ? C.blindsText(it) : nx ? (nx.type === 'break' ? `Break ${nx.minutes} min` : C.blindsText(nx)) : 'last level');
  const nb = C.nextBreakIn(L, at); set('brk', nb == null ? '—' : nb === 0 ? 'now' : C.mmss(nb));
  set('reg', reg.open ? (at.started ? C.mmss(reg.left) : 'open') : 'closed');
  document.querySelectorAll('[data-clk="time"]').forEach((el) => el.classList.toggle('paused', !at.running));
  holdPop(at);
  document.querySelectorAll('[data-clk="startbtn"]').forEach((el) => { el.textContent = at.running ? 'Pause' : at.started ? 'Resume' : S.data.config.preMinutes > 0 ? `Start · ${S.data.config.preMinutes} min countdown` : 'Start'; el.className = (at.running ? 'bad' : 'go') + ' big'; });
}
setInterval(tick, 250);
// Last minute of late registration: the clock has paused by itself. Confirm every Re-Entry / Add-on is entered, then Resume.
function holdPop(at) {
  const show = at.hold && S.data && S.data.tourney.status === 'running' && !readOnly();
  let el = $('holdpop');
  if (!show) { if (el) el.remove(); return; }
  if (el) return;
  el = document.createElement('div'); el.id = 'holdpop';
  el.style.cssText = 'position:fixed;inset:0;z-index:90;background:rgba(0,0,0,.7);display:flex;align-items:center;justify-content:center;padding:20px';
  el.innerHTML = `<div style="background:#0f2138;border:2px solid var(--gold,#E8A317);border-radius:16px;padding:22px 24px;max-width:460px;width:100%;box-shadow:0 10px 40px rgba(0,0,0,.6)">
    <div class="cond" style="font-size:22px;color:var(--gold,#E8A317);font-weight:800">CLOCK PAUSED · LAST MINUTE OF LATE REGISTRATION</div>
    <p style="font-size:17px;margin:12px 0 6px">Are all <b>Re-Entries</b> and <b>Add-ons</b> done?</p>
    <div class="sub">Check the Cage has entered every one. Registration closes when this last minute runs out.</div>
    <div class="row" style="margin-top:16px;justify-content:flex-end"><button class="go big" id="holdgo">All done · Resume</button></div></div>`;
  document.body.appendChild(el);
  $('holdgo').onclick = async (e) => { e.target.disabled = true; e.target.textContent = 'Resuming…'; await act('clock', { action: 'start' }, 'Confirmed · clock running'); const p = $('holdpop'); if (p && !clockNow().hold) p.remove(); else if (p) { e.target.disabled = false; e.target.textContent = 'All done · Resume'; } };
}

/* ---------------- member card reader & search ---------------- */
// A USB reader types the card number very fast and presses Enter (same rule as the cage page).
const KB = { buf: '', last: 0, start: 0 };
document.addEventListener('keydown', (e) => {
  if (S.route.view !== 'cage' || S.route.page !== 't') return;
  const t = performance.now();
  if (e.key === 'Enter') {
    const fast = KB.buf.length >= 7 && t - KB.last < 150 && (KB.last - KB.start) / Math.max(1, KB.buf.length - 1) < 60;
    if (fast) { e.preventDefault(); e.stopPropagation(); const code = KB.buf; KB.buf = ''; const mq = $('mq'); if (mq) mq.value = ''; S.q = ''; cardTap(code); return; }
    KB.buf = ''; return;
  }
  const c = e.code || ''; const ch = /^Digit\d$/.test(c) ? c.slice(5) : /^Numpad\d$/.test(c) ? c.slice(6) : /^Key[A-Z]$/.test(c) ? c.slice(3) : e.key && e.key.length === 1 ? e.key : '';
  if (!ch || e.ctrlKey || e.metaKey || e.altKey) return;
  if (t - KB.last > 150 || !KB.buf) { KB.buf = ch; KB.start = t; } else KB.buf += ch;
  KB.last = t;
}, true);
async function cardTap(raw) {
  const uid = String(raw).toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (S.payFor) { await payCardTap(uid); return; }
  S.selErr = ''; S.ticket = null;
  try {
    const r = await api('/cage/card/' + encodeURIComponent(uid));
    if (r.unknown) { S.sel = null; S.selErr = `Card ${uid} is not linked to a member. Link it at Cage → Member Card.`; }
    else if (r.inactive) { S.sel = null; S.selErr = `This card was turned off (lost / replaced)${r.member ? ' — ' + r.member.name + ' #' + r.member.member_no : ''}.`; }
    else { selectMember(r.member); S.sel.card_uid = uid; render(); }
  } catch (e) { S.selErr = e.message; }
  render();
}
async function payCardTap(uid) {
  const e = S.data.entries.find((x) => x.id === S.payFor);
  if (!e) return;
  try {
    const r = await api('/cage/card/' + encodeURIComponent(uid));
    if (r.unknown) S.payCard = { entry: e.id, ok: false, err: `Card ${uid} is not linked to any member.` };
    else if (r.inactive) S.payCard = { entry: e.id, ok: false, err: 'This card was turned off (lost / replaced).' };
    else if (r.member.member_no !== e.member_no) S.payCard = { entry: e.id, ok: false, err: `This is ${r.member.name} #${r.member.member_no}'s card, not ${nick(e)}'s. Prizes are paid only to the member.` };
    else S.payCard = { entry: e.id, ok: true, uid, name: r.member.name };
  } catch (x) { S.payCard = { entry: e.id, ok: false, err: x.message }; }
  render();
}
function selectMember(m) {
  S.sel = { member_no: m.member_no, name: m.name, nickname: m.nickname || '', nationality: m.nationality || '', status: m.status }; S.search = []; S.q = ''; S.selErr = '';
  if (m.status && m.status !== 'active') S.selErr = `${m.name} is ${m.status}.`;
  render();
  api('/members/' + encodeURIComponent(m.member_no) + '/photo').then((r) => { const el = $('mphoto'); if (el && r && r.data) el.innerHTML = `<img src="${esc(r.data)}" alt="">`; }).catch(() => {});
}
let searchT = 0, searchSeq = 0;
function memberSearch(text, cb) {
  clearTimeout(searchT); const t = text.trim().replace(/^#/, '');
  if (t.length < 2 && !/^\d$/.test(t)) { cb([]); return; }
  const seq = ++searchSeq;
  searchT = setTimeout(async () => {
    try {
      const qs = /^\d$/.test(t) ? [] : [t]; if (/^\d{1,5}$/.test(t)) qs.push(t.padStart(6, '0'));
      const rs = await Promise.all(qs.map((x) => api('/members?limit=8&q=' + encodeURIComponent(x)).catch(() => ({ members: [] }))));
      const seen = new Set(), out = [];
      for (const r of rs) for (const m of r.members || []) if (!seen.has(m.member_no)) { seen.add(m.member_no); out.push(m); }
      if (seq === searchSeq) cb(out);
    } catch { cb([]); }
  }, 220);
}
const drawSugg = (id, act) => { const box = $(id); if (box) box.innerHTML = S.search.map((x, i) => `<button data-act="${act}" data-i="${i}"><b>#${esc(x.member_no)}</b> ${esc(x.nickname || x.name)} <span class="sub">${esc(x.nationality || '')}</span></button>`).join(''); };

/* ---------------- events ---------------- */
document.addEventListener('input', (e) => {
  const el = e.target;
  if (el.id === 'mq') { S.q = el.value; const v = el.value.trim(); if (/^\d{7,}$/.test(v) || /^[0-9A-Fa-f]{8,}$/.test(v) && /\d/.test(v)) return; memberSearch(v, (l) => { S.search = l; drawSugg('msugg', 'pick'); }); return; }
  if (el.dataset.ppq != null && S.paper) { const i = Number(el.dataset.ppq); S.paper.search.i = i; memberSearch(el.value, (l) => { S.paper.search = { i, list: l }; const box = $('ppsugg' + i); if (box) box.innerHTML = paperSugg(i); }); S.paper.typed = el.value; return; }
  if (el.dataset.pp && S.paper) { const [i, k] = el.dataset.pp.split('.'); S.paper.rows[i][k] = el.value; return; }
  if (el.dataset.ppf && S.paper) { S.paper[el.dataset.ppf] = el.value; return; }
  if (el.id === 'mlq') { S.q = el.value; memberSearch(el.value, (l) => { S.search = l; drawSugg('mlsugg', 'mlpick'); }); return; }
  if (el.id === 'pq') { S.q = el.value; const pos = el.selectionStart; render(); const n = $('pq'); if (n) { n.focus(); n.setSelectionRange(pos, pos); } return; }
  if (el.id === 'guest') { S.guest = el.value; return; }
  if (el.id === 'lateby') { S.lateBy = el.value; render(); return; }
  if (el.id === 'pprice') { S.pprice = el.value; return; }
  if (el.id === 'tserial') { S.tserial = el.value; checkTicket(); return; }
  if (el.id === 'adoptser') { if (!S.adopt) return; S.adopt.serial = el.value; const g = document.querySelector('[data-act=pay-go]'), e = S.data.entries.find((x) => x.id === S.adopt.entry); if (g && e) g.disabled = !(g.dataset.okid && adoptReady(e)); return; }
  if (el.id === 'tserial2') { S.tserial2 = el.value; return; }
  if (el.id === 'preason') { S.preason = el.value; return; }
  if (el.id === 'payamt') { S.payAmt = el.value; return; }
  if (el.id === 'paynote') { S.payNote = el.value; return; }
  if (el.dataset.pe && S.payEdit) { const [i, k] = el.dataset.pe.split('.'); S.payEdit[i][k] = k === 'amount' ? Number(el.value) || 0 : el.value; const t = document.querySelector('[data-pe-total]'); if (t) t.textContent = C.peso(S.payEdit.reduce((a, r) => a + (Number(r.amount) || 0), 0)); return; }
  if (S.draft) setTimeout(updateSaveBar, 0);
  if (draftInput(el) && (el.dataset.live === 'gtd' || /^config\.(prize|buyin)\./.test(el.dataset.d || ''))) { const box = $('gtdcheck'); if (box) box.innerHTML = gtdCheckHtml(C.gtdCheck(S.draft.config)); }
});
document.addEventListener('change', (e) => {
  const el = e.target;
  if (el.id === 'xlsxf' && el.files[0]) { importFile(el.files[0]); el.value = ''; return; }
  if (el.id === 'newxlsx') { S.newImport = null; if (el.files[0]) readImport(el.files[0], C.defaultConfig()).then((r) => { S.newImport = r; const f = $('newf'); if (f && r.name && !f.name.value) f.name.value = r.name; if (f && r.day) f.day.value = r.day; toast('Read: ' + r.changed.join(' · ')); }).catch((x) => { el.value = ''; toast(x.message, true); }); return; }
  if (el.dataset.tkev && S.draft) { const t = S.draft.config.prize.tickets[Number(el.dataset.tkev)]; pickEvent(t, ticketEvents().find((x) => x.id === Number(el.value))); render(); return; }
  if ((el.dataset.pp || el.dataset.ppf) && S.paper) { if (el.dataset.ppf) S.paper[el.dataset.ppf] = el.value; render(); return; }
  if (el.dataset.pl != null && S.placeEdit) { S.placeEdit.order[Number(el.dataset.pl)] = Number(el.value) || null; el.blur(); render(); return; }
  if (el.id === 'plappr' && S.placeEdit) { S.placeEdit.by = el.value; el.blur(); render(); return; }
  if (el.id === 'pappr') { S.pappr = el.value; render(); return; }
  if (el.id === 'payappr') { S.payAppr = el.value; render(); return; }
  if (el.id === 'embedt') { try { localStorage.setItem('cage-tourney', el.value); } catch {} S.tid = null; embedRoute(); return; }
  if (el.id === 'pmode') { try { localStorage.setItem('tourney-print', el.value); } catch {} toast('Printer setting saved on this computer'); return; }
  if (el.id === 'lbsel') { location.hash = el.value ? '#/leaderboard/' + el.value : '#/leaderboard'; return; }
  if (el.dataset.act === 'multi') { S.multi = el.checked; S.picked = []; S.tile = null; render(); return; }
  if (el.dataset && el.dataset.d === 'config.rebuy.mode' && S.draft) { const r = S.draft.config.rebuy; if (!r.label || ['Re-Buy', 'Re-Entry', 'Rebuy'].includes(r.label)) r.label = el.value === 'rebuy' ? 'Re-Buy' : 'Re-Entry'; }
  if (el.dataset && el.dataset.d === 'config.anteMode' && S.draft) for (const l of S.draft.config.levels) if (l.type !== 'break') l.ante = el.value === 'bb' ? l.bb : el.value === 'off' ? 0 : l.ante;
  if (draftInput(el, true) && (el.tagName === 'SELECT' || el.type === 'checkbox' || el.type === 'time' || el.type === 'date')) render();
});
function draftInput(el, done) {
  if (!S.draft) return false;
  const val = () => el.type === 'checkbox' ? el.checked : el.type === 'number' || el.dataset.num ? Number(el.value) : el.value;
  if (el.dataset.d) { const parts = el.dataset.d.split('.'); let o = S.draft; for (const p of parts.slice(0, -1)) o = o[p]; o[parts[parts.length - 1]] = val(); return true; }
  if (el.dataset.lv) {
    const [i, k] = el.dataset.lv.split('.');
    let v = k === 'type' || k === 'chipRace' ? el.value : Number(el.value);
    // SB / BB / ante: steps of 100, never negative (rounded to the nearest 100).
    // While typing only mark it; when the field is left, round to the nearest 100.
    if (['sb', 'bb', 'ante'].includes(k)) {
      const r = Math.max(0, Math.round((v || 0) / C.BLIND_STEP) * C.BLIND_STEP);
      if (!done) el.classList.toggle('bad-in', r !== v);
      else { if (r !== v) { toast(`Blinds and ante go in steps of ${C.BLIND_STEP} and cannot be negative: ${v} → ${r}`, true); el.value = r; } v = r; el.classList.remove('bad-in'); }
    }
    S.draft.config.levels[i][k] = v;
    // BB ante same as the BB: follows the BB as it is typed.
    if (k === 'bb' && S.draft.config.anteMode === 'bb') { S.draft.config.levels[i].ante = v; const a = el.closest('tr') && el.closest('tr').querySelector('input[disabled]'); if (a) a.value = v; }
    return true;
  }
  if (el.dataset.tb) { const [i, k] = el.dataset.tb.split('.'); S.draft.config.tables[i][k] = k === 'open' ? el.checked : k === 'seats' ? Number(el.value) : el.value; return true; }
  return false;
}
document.addEventListener('submit', async (e) => {
  if (e.target.id === 'newf') {
    e.preventDefault(); const f = new FormData(e.target);
    try { const r = await api('/tournament/create', 'POST', { name: f.get('name'), day: f.get('day'), test: f.get('test') === 'on' || undefined, series_id: f.get('series_id') || null, copy_from: S.newImport || /^tpl:/.test(f.get('copy_from') || '') ? null : f.get('copy_from') || null, template: !S.newImport && /^tpl:/.test(f.get('copy_from') || '') ? f.get('copy_from').slice(4) : undefined, config: S.newImport ? S.newImport.config : undefined }); S.newImport = null; location.hash = `#/t/${r.id}/settings`; toast('Tournament created. Check the settings.'); }
    catch (x) { toast(x.message, true); }
  }
  if (e.target.id === 'serf') {
    e.preventDefault(); const f = new FormData(e.target);
    const points = f.get('ptype') === 'table' ? { type: 'table', table: String(f.get('table')).split(/[,\s]+/).filter(Boolean).map(Number), itmOnly: !!f.get('itmOnly') } : { type: 'formula', mult: Number(f.get('mult')) || 10, itmOnly: !!f.get('itmOnly') };
    try { await api('/tournament/series', 'POST', { id: S.seriesEdit.id || null, name: f.get('name'), from_day: f.get('from_day'), to_day: f.get('to_day'), points, active: S.seriesEdit.id ? !!f.get('active') : true }); S.seriesEdit = null; toast('Series saved'); loadList(); }
    catch (x) { toast(x.message, true); }
  }
});
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return;
  const el = e.target;
  if (el.id === 'mq') { e.preventDefault(); const v = el.value.trim(); if (!v) return; if (/^\d{7,}$/.test(v) || (/^[0-9A-Fa-f]{8,}$/.test(v) && /\d/.test(v))) { el.value = ''; S.q = ''; cardTap(v); return; }
    const n = v.replace(/^#?(EV-?)?/i, ''); memberSearch(v, (l) => { const h = l.find((m) => m.member_no.replace(/\D/g, '').replace(/^0+/, '') === n.replace(/^0+/, '')) || (l.length === 1 ? l[0] : null); if (h) selectMember(h); else { S.search = l; drawSugg('msugg', 'pick'); } }); }
  if (el.id === 'ann') { e.preventDefault(); document.querySelector('[data-act="ann"]').click(); }
  if (el.id === 'vreason') { e.preventDefault(); document.querySelector('[data-act="void-go"]').click(); }
});
const H = {
  async logout() { try { await api('/logout', 'POST', {}); } catch {} S.token = ''; sessionStorage.removeItem(KEY); sessionStorage.removeItem('cage-token'); sessionStorage.removeItem('ppm-session'); render(); },
  'sum-tab'(b) { S.sumTab = b.dataset.k; drawSum(); },
  'series-new'() { S.seriesEdit = { points: { type: 'formula', mult: 10 } }; render(); },
  'series-edit'(b) { const s = S.list.series.find((x) => x.id === Number(b.dataset.id)); S.seriesEdit = { ...s, points: JSON.parse(s.points || '{}') }; render(); },
  'series-cancel'() { S.seriesEdit = null; render(); },
  async clock(b) {
    let a = b.dataset.a; if (a === 'toggle') a = clockNow().running ? 'pause' : 'start';
    const d = S.data;
    // Countdown set in the blind structure: Start begins with it (before the clock has ever started).
    if (a === 'start' && !d.clock.startedAt && d.config.preMinutes > 0) { a = 'countdown'; b.dataset.v = d.config.preMinutes; }
    if (b.dataset.a === 'countdown') b.dataset.v = Number(($('premin') || {}).value) || 0;
    if ((a === 'start' || a === 'countdown') && d.tourney.status === 'setup' && (d.config.minPlayers || 0) > d.summary.remaining) { S.startShort = true; render(); toast(`Only ${d.summary.remaining} of ${d.config.minPlayers} players: a supervisor must approve.`, true); return; }
    if (a === 'reset' && !confirm('Reset this level to its full time?')) return;
    await act('clock', { action: a, arg: Number(b.dataset.v) || 0 });
  },
  async 'start-anyway'() { const by = $('stappr').value; if (!by) { toast('Choose the supervisor who approved it.', true); return; } if (await act('clock', S.data.config.preMinutes > 0 && !S.data.clock.startedAt ? { action: 'countdown', arg: S.data.config.preMinutes, approved_by: by } : { action: 'start', approved_by: by }, 'Clock started')) S.startShort = false; render(); },
  'start-x'() { S.startShort = false; render(); },
  async refundall() {
    const reason = $('rfreason').value.trim(), by = $('rfappr').value;
    if (!reason || !by) { toast('Write the reason and choose the supervisor.', true); return; }
    if (!confirm('Cancel this tournament and refund every buy-in? This cannot be undone.')) return;
    try { const r = await api(`/tournament/${S.tid}/refundall`, 'POST', { reason, approved_by: by }); S.refunds = r.refunds; toast('Tournament cancelled · give the money back'); await loadT(); } catch (x) { toast(x.message, true); }
  },
  async goto() { const i = Number($('goto').value); if (confirm(`Go to ${C.itemLabel(levels(), i)}?`)) await act('clock', { action: 'goto', arg: i }); },
  async settime() { const m = /^(\d{1,3}):([0-5]\d)$/.exec($('settime').value.trim()); if (!m) { toast('Type the time as mm:ss, e.g. 12:30', true); return; } await act('clock', { action: 'set', arg: Number(m[1]) * 60 + Number(m[2]) }); },
  async ann() { await saveCfg({ announcement: $('ann').value }, 'Announcement on the TV'); },
  async 'ann-clear'() { await saveCfg({ announcement: '' }, 'Announcement cleared'); },
  async hand() { await act('clock', { action: 'hand', arg: Math.round(S.data.config.h4hMinutes * 60) }, `Hand finished · −${S.data.config.h4hMinutes} min`); },
  async h4h() { const on = !S.data.config.h4h; await saveCfg({ h4h: on }, on ? 'Hand-for-hand started · clock stopped' : 'Hand-for-hand ended · clock running'); },
  async 'reg-toggle'() { const closed = !S.data.config.regClosed; if (closed && !confirm('Close registration now? No more buy-ins or rebuys.')) return; await saveCfg({ regClosed: closed }, closed ? 'Registration closed' : 'Registration reopened', closed ? 'Registration closed by hand' : 'Registration reopened'); },
  async finish() {
    const act2 = S.data.entries.filter((e) => e.status === 'active' || e.status === 'waiting');
    if (act2.length > 1) { S.deal = act2.map((e) => e.id); render(); return; }
    if (confirm('Finish the tournament? Places are final and the overlay (if any) goes to the cage books.')) await act('finish', {}, 'Tournament finished');
  },
  async champion(b) {
    const e = S.data.entries.find((x) => x.id === Number(b.dataset.id)); if (!e) return;
    if (!confirm(`${nick(e)} is the Champion. Finish the tournament?\nPlaces are final and the overlay (if any) goes to the cage books.`)) return;
    S.tile = null; await act('finish', { champion: e.id }, `🏆 ${nick(e)} is the Champion · tournament finished — pay the prizes at Payouts / Cage`);
  },
  'deal-up'(b) { const i = Number(b.dataset.i); [S.deal[i - 1], S.deal[i]] = [S.deal[i], S.deal[i - 1]]; render(); },
  'deal-down'(b) { const i = Number(b.dataset.i); [S.deal[i + 1], S.deal[i]] = [S.deal[i], S.deal[i + 1]]; render(); },
  'deal-cancel'() { S.deal = null; render(); },
  async 'deal-go'() { if (!confirm('Finish with this order?')) return; const order = S.deal.filter((id) => S.data.entries.some((e) => e.id === id && (e.status === 'active' || e.status === 'waiting'))); S.deal = null; await act('finish', { order }, 'Finished by deal — pay the players at Payouts / Cage'); },
  async reopen() { if (confirm('Reopen this tournament? The overlay record in the cage is cancelled until it finishes again.')) await act('reopen', {}, 'Reopened'); },
  plan(b) {
    const players = S.data.entries.filter((e) => e.status === 'active').map((e) => ({ id: e.id, table: e.tbl, seat: e.seat }));
    try { S.plan = { why: b.dataset.k, table: b.dataset.t, moves: b.dataset.k === 'final' ? C.finalPlan(S.data.config.tables, players, b.dataset.t) : C.breakPlan(S.data.config.tables, players, b.dataset.t) }; }
    catch (x) { toast(x.message, true); }
    render();
  },
  async 'close-table'(b) { await saveCfg({ tables: S.data.config.tables.map((t) => (t.name === b.dataset.t ? { ...t, open: false } : t)) }, b.dataset.t + ' closed', 'Closed ' + b.dataset.t); },
  'plan-cancel'() { S.plan = null; render(); },
  async 'plan-go'() { const p = S.plan; S.plan = null; await act('move', { moves: p.moves.map((m) => ({ id: m.id, table: m.table, seat: m.seat })), why: p.why, table: p.table }, p.why === 'final' ? 'Final table seats drawn' : `${p.table} broken`); },
  seltable(b) { S.selTable = b.dataset.t; render(); },
  async hold(b) { const t = b.dataset.t; if (!confirm(`Don't open ${t} yet? Its player(s) go on the waiting list (first in line) and get the next free seat.`)) return; await act('holdtable', { table: t }, `${t} stays closed · player waits`); },
  async tenseat(b) {
    const t = b.dataset.t, n = Number(b.dataset.n) || 10, pull = Number(b.dataset.pull) || undefined, p = pull && S.data.entries.find((e) => e.id === pull);
    if (!confirm(n === 10 ? `${t} plays 10-handed (Seat 10 opens)?${p ? `\n${nick(p)} moves to ${t} Seat 10 now — no split.` : ''}` : `${t} back to 9 seats (Seat 10 closes)?`)) return;
    await act('tableseats', { table: t, seats: n, pull }, n === 10 ? `${t} 10-handed` : `${t} back to 9 seats`);
  },
  async opentable(b) { const t = b.dataset.t; if (!confirm(`Open ${t} and seat the waiting list there?`)) return; await act('opentable', { table: t }, `${t} opened`); },
  'balance-pick'(b) { S.moveTo = { balance: true, from: b.dataset.from, to: b.dataset.to, seat: Number(b.dataset.seat), seats: (b.dataset.seats || '').split(',').map(Number).filter(Boolean), count: Number(b.dataset.count) || 1 }; S.tile = null; render(); },
  async 'balance-go'(b) { const e = S.data.entries.find((x) => x.id === Number(b.dataset.id)), mv = balanceMoves(S.moveTo, e); S.tile = null; S.moveTo = null;
    await act('move', { moves: mv.map((m) => ({ id: m.id, table: m.table, seat: m.seat })), why: 'balance' }, mv.length > 1 ? `${mv.length} players moved` : 'Moved'); },
  tile(b) {
    const id = Number(b.dataset.id);
    if (S.multi) { S.picked = S.picked.includes(id) ? S.picked.filter((x) => x !== id) : [...S.picked, id]; render(); return; }
    const e = S.data.entries.find((x) => x.id === id);
    if (S.moveTo && S.moveTo.balance && e.tbl !== S.moveTo.from) { toast(`Tap a player on ${S.moveTo.from}.`, true); return; }
    S.tile = S.tile === id ? null : id; render();
  },
  'tile-close'() { S.tile = null; S.moveTo = null; render(); },
  async bust(b) { const e = S.data.entries.find((x) => x.id === Number(b.dataset.id));
    if (S.data.config.bounty && S.data.config.bounty.amount) { S.ko = { ids: [e.id], tie: false }; S.tile = null; render(); return; }
    if (!confirm(`${nick(e)} (${e.tbl} seat ${e.seat}) is out?`)) return; S.tile = null; await act('bust', { entry_ids: [e.id] }, (r) => `${nick(e)} out${r.placed ? '' : ' (can still ' + S.data.config.rebuy.label.toLowerCase() + ')'}`); },
  async 'bust-multi'(b) {
    const tie = b.dataset.tie === '1', names = S.picked.map((id) => nick(S.data.entries.find((e) => e.id === id))).join(', ');
    if (!confirm(`${names} out${tie ? ' in the same hand (they share their places)' : ' in this order'}?`)) return;
    const ids = S.picked; S.picked = []; S.multi = false;
    if (S.data.config.bounty && S.data.config.bounty.amount) { S.ko = { ids, tie }; render(); return; }
    await act('bust', { entry_ids: ids, tie }, 'Players out');
  },
  async ko(b) { const k = S.ko; S.ko = null; await act('bust', { entry_ids: k.ids, tie: k.tie, by: Number(b.dataset.by) || undefined }, b.dataset.by ? 'Out · bounty to ' + nick(S.data.entries.find((x) => x.id === Number(b.dataset.by))) : 'Out'); },
  'ko-x'() { S.ko = null; render(); },
  async 'ko-other'() { const v = ($('koother') || {}).value; if (!v) return; await H.ko({ dataset: { by: v } }); },
  'link-open'(b) { S.linkId = Number(b.dataset.id); render(); const i = $('lkno'); if (i) i.focus(); },
  'link-x'() { S.linkId = null; render(); },
  async 'link-go'(b) {
    const no = $('lkno').value.trim(), by = $('lkappr').value;
    if (!no || !by) { toast('Type the member number and choose the supervisor.', true); return; }
    if (await act('linkmember', { entry_id: Number(b.dataset.id), member_no: no, approved_by: by }, (r) => `Linked to #${no} (${r.entries} entr${r.entries === 1 ? 'y' : 'ies'})`)) S.linkId = null;
    render();
  },
  async unbust(b) { const e = S.data.entries.find((x) => x.id === Number(b.dataset.id)); if (confirm(`Put ${nick(e)} back in at ${e.tbl} seat ${e.seat}?`)) await act('unbust', { entry_id: e.id }, `${nick(e)} back in`); },
  async 'move-here'(b) { const e = S.data.entries.find((x) => x.id === S.tile); S.tile = null; await act('move', { moves: [{ id: e.id, table: b.dataset.t, seat: Number(b.dataset.s) }], why: 'manual' }, `${nick(e)} → ${b.dataset.t} seat ${b.dataset.s}`); },
  async 'move-go'(b) { S.tile = null; S.moveTo = null; await act('move', { moves: [{ id: Number(b.dataset.id), table: b.dataset.t, seat: Number(b.dataset.s) }], why: b.dataset.why }, 'Moved'); },
  pick(b) { selectMember(S.search[Number(b.dataset.i)]); },
  'pp-pick'(b) { const P = S.paper, i = Number(b.dataset.i), m = P.search.list[Number(b.dataset.k)]; if (P.rows.some((r, j) => j !== i && r.member_no === m.member_no)) { toast(`#${m.member_no} is already on the sheet: put the rebuys / add-ons on that row.`, true); return; } Object.assign(P.rows[i], { member_no: m.member_no, label: `${m.nickname || ''} ${m.name !== m.nickname ? '· ' + m.name : ''}`.trim(), guest_name: '' }); P.search = { i: -1, list: [] }; render(); const nx = $('ppq' + (i + 1)); if (nx) nx.focus(); },
  'pp-guest'(b) { const P = S.paper, i = Number(b.dataset.i), name = prompt('Guest name (not a member):', P.typed || ''); if (!name) return; Object.assign(P.rows[i], { guest_name: name.trim(), member_no: '', label: '' }); P.search = { i: -1, list: [] }; render(); },
  'pp-clear'(b) { Object.assign(S.paper.rows[Number(b.dataset.i)], { member_no: '', label: '', guest_name: '' }); render(); },
  'pp-del'(b) { S.paper.rows.splice(Number(b.dataset.i), 1); if (!S.paper.rows.length) S.paper.rows.push(paperRow()); render(); },
  'pp-add'() { S.paper.rows.push(paperRow()); render(); },
  'pp-save'() { paperSave(); },
  mlpick(b) { const m = S.search[Number(b.dataset.i)]; S.search = []; S.q = ''; S.member = null; location.hash = '#/member/' + encodeURIComponent(m.member_no); },
  'sel-clear'() { S.sel = null; S.selErr = ''; render(); },
  async 'test-copy'() {
    const d = S.data;
    if (!confirm(`Make a TEST copy of "${d.tourney.name}" for practice? Same settings, no players, nothing goes to the Cage books.`)) return;
    try { const r = await api('/tournament/create', 'POST', { name: 'TEST · ' + d.tourney.name, day: S.list ? S.list.today : d.tourney.day, copy_from: d.tourney.id, test: true }); await loadList(); location.hash = `#/t/${r.id}/settings`; toast('TEST tournament created'); }
    catch (x) { toast(x.message, true); }
  },
  'guest-pick'(b) { const e = S.data.entries.find((x) => x.id === Number(b.dataset.id)); if (!e) return; S.sel = { member_no: '', name: e.name, nickname: e.nick || e.name, guest: true, entry_id: e.id }; S.guest = ''; S.selErr = ''; render(); },
  guest() { const n = S.guest.trim(); if (!n) { toast('Type the guest name.', true); return; } const e = S.data.entries.find((x) => !x.member_no && x.name.toLowerCase() === n.toLowerCase() && x.status !== 'void'); S.sel = { member_no: '', name: n, nickname: n, guest: true, entry_id: e ? e.id : null }; S.selErr = ''; render(); },
  method(b) { S.method = b.dataset.k; render(); },
  usetk(b) { if (S.method === 'ticket' && S.trest === 'ticket' && S.tserial && serialOf(S.tserial) !== b.dataset.k) { S.tserial2 = b.dataset.k; render(); return; } S.method = 'ticket'; S.tserial = b.dataset.k; S.promo = ''; S.tcheck = null; checkTicket(); },
  trest(b) { S.trest = b.dataset.k; render(); },
  promo(b) { S.promo = b.dataset.k; render(); },
  async register(b) {
    const m = S.sel; if (!m) return;
    const promo = S.method === 'ticket' || (S.promo === 'dress' && b.dataset.k !== 'rebuy') ? '' : S.promo;
    // Late catch-up for a player already out: record the re-buy only (they stay out).
    const outOnly = S.lateBy && b.dataset.k === 'rebuy' && m && S.data.entries.some((e) => (m.member_no ? e.member_no === m.member_no : e.id === m.entry_id) && e.status === 'busted') && !S.data.entries.some((e) => (m.member_no ? e.member_no === m.member_no : e.name === m.name) && e.status === 'active');
    if (outOnly && !confirm(`${m.nickname || m.name} is out. Record this ${S.data.config.rebuy.label} only (paper catch-up), without bringing them back?\nOK = record only · Cancel = do nothing`)) return;
    if (S.method === 'ticket' && b.dataset.double === '1' && S.trest === 'ticket' && !S.tserial2.trim()) { toast('Type the serial of the 2nd ticket (or choose Cash / Chips for the second half).', true); return; }
    if (S.method === 'ticket' && !S.tserial.trim()) { toast('Type the serial number written on the ticket.', true); const i = $('tserial'); if (i) i.focus(); return; }
    if (S.method === 'ticket' && b.dataset.double === '1' && S.trest !== 'ticket') { const p0 = b.dataset.k === 'addon' ? S.data.config.addon : S.data.config.rebuy, half = (p0.doubleContrib ?? p0.contrib * 2) + (p0.doubleFee ?? p0.fee) - (p0.contrib + p0.fee); if (!confirm(`Double ${b.dataset.k === 'addon' ? 'Add-on' : S.data.config.rebuy.label}: the ticket pays ${C.peso(p0.contrib + p0.fee)}.\nTake the other ${C.peso(half)} in ${S.trest}.`)) return; }
    if (S.method === 'ticket' && b.dataset.with && !confirm(`The ticket pays the ${b.dataset.k === 'buyin' ? 'Buy-in' : S.data.config.rebuy.label}.\nTake the ${b.dataset.with === 'double' ? 'Double ' : ''}Add-on in ${S.trest === 'chips' ? 'chips' : 'cash'}.`)) return;
    const r = await act('register', { with_addon: b.dataset.with || undefined, action: b.dataset.k, ticket_serial: S.method === 'ticket' ? S.tserial.trim() : undefined, ticket_serial2: S.method === 'ticket' && b.dataset.double === '1' && S.trest === 'ticket' ? S.tserial2.trim() || undefined : undefined, rest_method: S.method === 'ticket' && (b.dataset.double === '1' || b.dataset.with) && S.trest !== 'ticket' ? S.trest : undefined, record_only: outOnly || undefined, double: b.dataset.double === '1' || undefined, late_approved_by: S.lateBy || undefined, member_no: m.member_no || undefined, guest_name: m.guest && !m.entry_id ? m.name : undefined, entry_id: m.guest ? m.entry_id : undefined, method: S.method,
      card_uid: m.card_uid || undefined, promo, price: promo === 'special' ? Number(S.pprice) : undefined, reason: promo && promo !== 'dress' ? S.preason : undefined, approved_by: promo && promo !== 'dress' ? S.pappr : undefined });
    if (r) { S.promo = ''; S.pprice = ''; S.preason = ''; S.pappr = ''; S.tserial = ''; S.tserial2 = ''; S.trest = 'cash'; S.tcheck = null; S.mtk = { k: '', list: [] }; if (S.method === 'ticket') S.method = 'cash'; }
    if (r) { S.ticket = r; if (m.guest && r.seat) { const e = S.data.entries.filter((x) => !x.member_no && x.name === m.name).pop(); if (e) S.sel.entry_id = e.id; } render(); const mode = printMode(); if (mode !== 'off') printSlips(slipsFor(r, mode)); }
  },
  print() { if (confirm("Reprint both copies? The new Dealer's copy is marked REPRINT.")) printSlips(slipsFor(S.ticket, 'both', true)); },
  reprint(b) { reprint(Number(b.dataset.id), b.dataset.k); },
  // A sample buy-in for this tournament (sample player, first table): the real receipt + seat card layout, marked TEST.
  'print-test'() {
    const cfg = S.data.config, bty = cfg.bounty ? cfg.bounty.amount || 0 : 0, t = cfg.tables.find((x) => x.open) || { name: 'T5' };
    const x = { id: 0, pcount: 1, kind: 'buyin', method: 'cash', contrib: cfg.buyin.contrib, fee: cfg.buyin.fee, bounty: bty, amount: cfg.buyin.contrib + cfg.buyin.fee + bty, list_price: cfg.buyin.contrib + cfg.buyin.fee + bty, chips: cfg.buyin.stack, at: Math.floor(now() / 1000), actor: S.user, promo: '' };
    const e = { id: 0, name: 'Sample Player', nick: 'Sample', member_no: 'EV-000000', tbl: t.name, seat: 1, status: 'active' };
    const mode = printMode() === 'off' ? 'both' : printMode();
    const html = (mode !== 'seat' ? receiptSlip(x, e) : '') + (mode !== 'receipt' ? dealerSlip(e, x) : '');
    printSlips(html.replace(/<div class="slip">/g, '<div class="slip"><div class="pf"><b>*** TEST PRINT · NOT A RECEIPT ***</b></div>'));
  },
  'ticket-close'() { S.ticket = null; S.sel = null; render(); const q = $('mq'); if (q) q.focus(); },
  void(b) { S.voidId = Number(b.dataset.id); render(); const i = $('vreason'); if (i) i.focus(); },
  async 'void-go'(b) { const reason = ($('vreason') || {}).value || ''; if (!reason.trim()) { toast('Write why.', true); return; } S.voidId = null; await act('void', { tx_id: Number(b.dataset.id), reason }, 'Cancelled — the cage record is cancelled too'); },
  adopt(b) { if (S.adopt) S.adopt.mode = b.dataset.k; render(); },
  payfor(b) { S.adopt = null; S.payFor = Number(b.dataset.id) || null; S.payKind = b.dataset.k || 'prize'; S.payCard = null; S.payAmt = null; S.payNote = ''; S.payAppr = ''; render(); },
  async 'paybounty-go'(b) {
    const e = S.data.entries.find((x) => x.id === Number(b.dataset.id)), w = bountyList().find((x) => x.entry.id === e.id);
    if (!w || !confirm(`Pay ${nick(e)} ${C.peso(w.amount)} bounty (${w.victims.length}) in ${S.method === 'chips' ? 'chips' : 'cash'}?`)) return;
    if (!noCardOk(e)) return;
    const pc = S.payCard; S.payFor = null; S.payCard = null;
    const r = await act('paybounty', { entry_id: e.id, method: S.method === 'chips' ? 'chips' : 'cash', card_uid: pc && pc.ok ? pc.uid : undefined, approved_by: pc && pc.ok ? undefined : S.payAppr || undefined }, `Paid ${nick(e)} ${C.peso(w.amount)} bounty`); S.payAppr = '';
    const x = r && S.data.tx.find((t) => t.entry_id === e.id && t.kind === 'bounty' && !t.voided);
    if (x && printMode() !== 'off') printSlips(receiptSlip(x, e));
  },
  'payfor-go'(b) { location.hash = `#/t/${S.tid}/cage`; setTimeout(() => { S.payFor = Number(b.dataset.id); S.payKind = 'prize'; S.payCard = null; S.payAmt = null; S.payNote = ''; render(); }, 50); },
  paym(b) { S.method = b.dataset.k; render(); },
  async payreq(b) {
    const e = S.data.entries.find((x) => x.id === Number(b.dataset.id)), reason = ($('rqreason') || {}).value || '';
    if (!reason.trim()) { toast('Write why the member card is not here.', true); return; }
    const amount = Number($('payamt').value), note = $('paynote').value.trim();
    await act('payrequest', { entry_id: e.id, amount, method: S.method === 'chips' ? 'chips' : 'cash', reason, note }, 'Approval requested · a supervisor approves it on their screen');
  },
  async decide(b) {
    const ok = b.dataset.k === 'yes', r = (S.data.requests || []).find((x) => x.id === Number(b.dataset.id)), e = r && S.data.entries.find((x) => x.id === r.entry_id);
    if (!r || (S.role !== 'master' && !confirm(`${ok ? 'APPROVE' : 'Reject'}: pay ${e ? nick(e) + ' #' + e.member_no : ''} ${C.peso(r.amount)} in ${r.method} WITHOUT the member card?\nReason: ${r.reason}\nAsked by: ${r.requested_by}`))) return;
    await act('decide', { request_id: r.id, approve: ok }, ok ? 'Approved' : 'Rejected');
  },
  async 'pay-go'(b) { const e = S.data.entries.find((x) => x.id === Number(b.dataset.id)); const amount = Number($('payamt').value), note = $('paynote').value.trim();
    if (!confirm(`Pay ${nick(e)} ${C.peso(amount)} in ${S.method === 'chips' ? 'chips' : 'cash'}?`)) return;
    if (!noCardOk(e)) return;
    const ad = S.adopt && S.adopt.entry === e.id && S.adopt.mode === 'old' ? S.adopt.serial : '', other = !!ad && !S.adopt.found.some((t) => t.serial === serialOf(ad));
    if (other && !confirm(`Ticket ${serialOf(ad)} is not recorded for ${nick(e)}.\nDoes ${nick(e)} hold this paper ticket? It will be recorded for them.`)) return;
    const pc = S.payCard; S.payFor = null; S.payCard = null;
    const rq = !(pc && pc.ok) && e.member_no && !S.payAppr ? (S.data.requests || []).find((x) => x.entry_id === e.id && x.status === 'approved') : null;
    const r = await act('pay', { adopt: ad ? [ad] : undefined, adopt_other: other || undefined, entry_id: e.id, method: S.method === 'chips' ? 'chips' : 'cash', amount, note, card_uid: pc && pc.ok ? pc.uid : undefined, request_id: rq ? rq.id : undefined, approved_by: pc && pc.ok ? undefined : S.payAppr || undefined }, `Paid ${nick(e)} ${C.peso(amount)}`); S.payAppr = ''; S.adopt = null;
    const won = (r && (r.tickets || (r.ticket ? [r.ticket] : []))) || [];
    if (won.length) alert(`Ticket prize for ${nick(e)}:\n\n${won.map((t) => `SERIAL NUMBER  ${t.serial}\n${t.note ? t.note + '\n' : ''}Value ${C.peso(t.value)} · valid until ${t.valid_to}${t.for_tourney ? '\nOnly for ' + t.for_tourney : ''}`).join('\n\n')}\n\n${won.every((t) => t.adopted) ? 'Already handed out: now recorded as the prize, presale cash cancelled. Nothing more to give.\n門票已發出，已改成獎品票，不用再給。' : 'Write the serial and the valid date on the tournament ticket and give it to the player.\n請把序號和有效日期寫在門票上交給玩家。'}`);
    const x = r && S.data.tx.find((t) => t.entry_id === e.id && t.kind === 'payout' && !t.voided);
    if (x && printMode() !== 'off') printSlips(receiptSlip(x, S.data.entries.find((y) => y.id === e.id))); },
  filter(b) { S.filter = b.dataset.k; render(); },
  'pl-start'() { const n = Math.max(1, S.data.summary.payouts.places || 1), h = (i) => (S.data.entries.find((e) => e.place === i + 1 && e.status !== 'void') || {}).id || null; S.placeEdit = { order: Array.from({ length: n }, (_, i) => h(i)), by: '' }; render(); },
  'pl-cancel'() { S.placeEdit = null; render(); },
  async 'pl-save'() { const P = S.placeEdit; const r = await act('places', { order: P.order, approved_by: P.by }, 'Places corrected'); if (r) { S.placeEdit = null; render(); } },
  'pe-start'() { S.payEdit = S.data.summary.payouts.rows.map((r) => ({ amount: r.amount, note: r.note || '' })); if (!S.payEdit.length) S.payEdit = [{ amount: 0, note: '' }]; render(); },
  'pe-add'() { S.payEdit.push({ amount: 0, note: '' }); render(); },
  'pe-del'(b) { S.payEdit.splice(Number(b.dataset.i), 1); render(); },
  'pe-cancel'() { S.payEdit = null; render(); },
  async 'pe-save'() { const rows = S.payEdit.filter((r, i) => r.amount > 0 || r.note || i === 0); const sum = rows.reduce((a, r) => a + r.amount, 0), pool = S.data.summary.pool;
    const by = ($('peappr') || {}).value; if (!by) { toast('Choose the supervisor who approved the change.', true); return; }
    if (sum !== pool && !confirm(`The list adds up to ${C.peso(sum)} but the prize pool is ${C.peso(pool)}. Save anyway?`)) return;
    try { await api(`/tournament/${S.tid}/setup`, 'POST', { config: { ...S.data.config, payoutOverride: rows }, approved_by: by, log: 'Payout list set by hand, approved by ' + by }); S.payEdit = null; toast('Payout list saved'); await loadT(); } catch (x) { toast(x.message, true); } },
  async 'pe-reset'() { if (confirm('Go back to the ITM template amounts?')) await saveCfg({ payoutOverride: null }, 'Back to the template', 'Payouts back to the ITM template'); },
  async itm(b) { await saveCfg({ itm: { ...S.data.config.itm, template: b.dataset.k } }, 'ITM template changed', 'ITM template: ' + b.dataset.k); },
  async 'itm-places'() { await saveCfg({ itm: { ...S.data.config.itm, places: Number($('itmplaces').value) || 1 } }, 'Saved'); },
  async save() {
    const D = S.draft;
    try { C.cleanConfig(D.config); } catch (x) { toast(x.message, true); return; }
    const bad = D.config.prize.tickets.find((t) => !(t.value > 0) || (C.prizeKind(t) === 'item' && !String(t.note || '').trim()));
    if (bad) { toast(`Non-cash prizes: write the name and the value (₱) for place ${bad.from}, or remove the line.`, true); return; }
    if (readOnly()) return;
    try { await api(`/tournament/${S.tid}/setup`, 'POST', { name: D.name, day: D.day, series_id: D.series_id ? Number(D.series_id) : null, config: D.config, log: S.importNote ? 'Settings uploaded from Excel' : 'Settings saved' }); S.draft = null; S.importNote = ''; toast('Settings saved'); await loadT(); }
    catch (x) { toast(x.message, true); }
  },
  settab(b) { S.setTab = b.dataset.k; render(); },
  'draft-reset'() { S.draft = null; S.importNote = ''; render(); },
  'report-print'() { reportPrint(); },
  'report-csv'() { reportCsv(); },
  'gtd-add'() { S.draft.config.prize.gtdTable.push({ amount: 0, note: '' }); render(); },
  'gtd-del'(b) { S.draft.config.prize.gtdTable.splice(Number(b.dataset.i), 1); render(); },
  'gtd-clear'() { if (confirm('Clear the guaranteed payout table (use the ITM template)?')) { S.draft.config.prize.gtdTable = []; render(); } },
  'gtd-fill'() { const c = S.draft.config; if (!c.prize.guarantee) { toast('Type the guarantee first.', true); return; } if (!(c.buyin.contrib > 0)) { toast('Type the buy-in prize pool part first.', true); return; } c.prize.gtdTable = C.gtdFromTemplate(c); render(); },
  'tk-add'(b) {
    const item = b.dataset.k === 'item', T = S.draft.config.prize.tickets;
    T.push(item ? { kind: 'item', tourney_id: null, from: 1, to: 1, value: 0, note: '' } : { kind: 'ticket', tourney_id: null, from: 1, to: 1, value: 0, note: '' });
    const first = ticketEvents()[0]; if (!item && first) pickEvent(T[T.length - 1], first);
    render();
  },
  'tk-del'(b) { S.draft.config.prize.tickets.splice(Number(b.dataset.i), 1); render(); },
  'tb-add'() { const T = S.draft.config.tables; let n = T.length + 1; while (T.some((t) => t.name === 'T' + n)) n++; T.push({ name: 'T' + n, seats: 9, open: true }); render(); },
  'tb-del'(b) { S.draft.config.tables.splice(Number(b.dataset.i), 1); render(); },
  'tb-up'(b) { mv(S.draft.config.tables, Number(b.dataset.i), -1); },
  'tb-down'(b) { mv(S.draft.config.tables, Number(b.dataset.i), 1); },
  'lv-up'(b) { mv(S.draft.config.levels, Number(b.dataset.i), -1); },
  'lv-down'(b) { mv(S.draft.config.levels, Number(b.dataset.i), 1); },
  'lv-del'(b) { S.draft.config.levels.splice(Number(b.dataset.i), 1); render(); },
  'lv-ins'(b) { const L = S.draft.config.levels, i = Number(b.dataset.i), l = L[i]; L.splice(i + 1, 0, { ...l }); render(); },
  'lv-add'(b) { const L = S.draft.config.levels, last = [...L].reverse().find((l) => l.type !== 'break') || { sb: 100, bb: 200, ante: 200, minutes: 15 };
    L.push(b.dataset.k === 'break' ? { type: 'break', sb: 0, bb: 0, ante: 0, minutes: 10 } : { type: 'level', sb: last.sb * 2, bb: last.bb * 2, ante: S.draft.config.anteMode === 'off' ? 0 : last.ante * 2, minutes: last.minutes }); render(); },
  'lv-mins'() { const v = Number(prompt('Minutes for every level (breaks stay):', '15')); if (!(v > 0)) return; S.draft.config.levels.forEach((l) => { if (l.type !== 'break') l.minutes = v; }); render(); },
  async 'cancel-t'() { if (!confirm('Cancel this tournament?')) return; await act('cancel', {}, 'Cancelled'); },
  async 'delete-t'() { if (!confirm('Delete this tournament completely? This cannot be undone.')) return; try { await api(`/tournament/${S.tid}/delete`, 'POST', {}); toast('Deleted'); location.hash = '#/'; } catch (x) { toast(x.message, true); } },
};
const mv = (arr, i, d) => { const j = i + d; if (j < 0 || j >= arr.length) return; [arr[i], arr[j]] = [arr[j], arr[i]]; render(); };
// A prize ticket for this tournament: value = the buy-in, name = the tournament's name.
function pickEvent(t, ev) { t.kind = 'ticket'; t.tourney_id = ev ? ev.id : null; if (ev) { t.value = ev.price; t.note = /ticket/i.test(ev.name) ? ev.name : ev.name + ' Ticket'; } }
async function saveCfg(patch, ok, log) {
  if (readOnly()) { toast('This account is read only.', true); return; }
  try { await api(`/tournament/${S.tid}/setup`, 'POST', { config: { ...S.data.config, ...patch }, log }); toast(ok); await loadT(); } catch (x) { toast(x.message, true); }
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]');
  if (!b || b.tagName === 'INPUT' || b.disabled) return;
  const h = H[b.dataset.act]; if (!h) return;
  e.preventDefault(); h(b);
});

// Paying a member without their card: the Cage names the supervisor and confirms the approval was given.
function noCardOk(e) {
  const pc = S.payCard && S.payCard.entry === e.id ? S.payCard : null;
  if (!e.member_no || (pc && pc.ok) || !S.payAppr) return true;
  return confirm(`${nick(e)} has no member card.\n\nHave you got approval from ${S.payAppr} to pay without the card?\n(Tell ${S.payAppr} in the Cage group first.)`);
}

/* ---------------- 80 mm thermal printer ---------------- */
// Printing goes through Chrome to the receipt printer (set it as this computer's default printer).
// With Chrome started with --kiosk-printing it prints straight away, without the print window.
// Each slip is its own page, so a printer set to "cut after each page" cuts between the Player's copy and the Dealer's copy.
const PRINT_MODES = [['off', 'Off (no printer yet)'], ['both', "Player's + Dealer's copy"], ['seat', "Dealer's copy only"], ['receipt', "Player's copy only"]];
// Off until the receipt printer is installed; each computer turns it on in Cage · Register.
const printMode = () => { try { return localStorage.getItem('tourney-print') || 'off'; } catch { return 'off'; } };
const KIND = (k) => (k === 'rebuy' ? S.data.config.rebuy.label : { buyin: 'Buy-in', addon: 'Add-on', payout: 'Prize', bounty: 'Bounty' }[k] || k);
// A money record's name: 'Double Re-Buy' / 'Double Add-on' when the note says Double.
const isDouble = (x) => /^Double\b/.test((x && x.note) || '');
const promoNote = (x) => String((x && x.note) || '').replace(/^Double( · )?/, '');
const KINDX = (x) => (isDouble(x) ? 'Double ' : '') + KIND(x.kind);
const when = (sec) => new Date(sec * 1000).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const line = (l, r, b) => `<div class="pl${b ? ' b' : ''}"><span>${l}</span><span>${r}</span></div>`;
const head = () => `<div class="ph">EVEREST POKER ROOM</div><div class="pc">${esc(S.data.tourney.name)}</div>`;
function receiptSlip(x, e, copy) {
  const cfg = S.data.config, paidIn = { cash: 'Cash', chips: 'Chips', ticket: 'Ticket (comp)', free: 'Free' }[x.method] || x.method;
  const who = e ? `${esc(e.name)}${e.member_no ? ' · #' + esc(e.member_no) : e.id ? ` (guest ${gcode(e)})` : ' (guest)'}` : '';
  if (x.kind === 'bounty') {
    return `<div class="slip">${head()}<div class="pt">BOUNTY RECEIPT</div>${line('Receipt', `T${S.tid}-${x.id}`)}${line('Date', when(x.at))}<div class="hr"></div>
      <div class="pw">${who}</div><div class="pf">Knocked out: ${esc(x.note)}</div>${line('Paid in', paidIn)}${line('Identity', x.card_uid ? 'Member card ✓ …' + esc(x.card_uid.slice(-4)) : x.approved_by ? 'ID checked by ' + esc(x.approved_by) : '')}
      <div class="hr"></div>${line('BOUNTY', C.peso(x.amount), true)}<div class="sig">Player signature</div><div class="sig">Cashier · ${esc(x.actor || S.user)}</div></div>`;
  }
  if (x.kind === 'payout') return prizeSlip(x, e, copy);
  return `<div class="slip">${head()}${reprintMark(copy)}<div class="pt">PLAYER'S COPY</div><div class="pw">TOURNAMENT ${esc(entryLabel(x).toUpperCase())} RECEIPT</div>
    ${line('No. T' + S.tid + '-' + x.id, countText(x))}<div class="pw">${who}</div>${seatBoxes(e, x)}<div class="hr"></div>
    ${x.method === 'ticket' ? `${line(esc(entryLabel(x)), C.peso(x.contrib))}${x.bounty ? line('Bounty', C.peso(x.bounty)) : ''}${line('Registration Fee', C.peso(x.fee || 0))}${line('TOTAL', C.peso(x.list_price || x.contrib + (x.fee || 0) + (x.bounty || 0)), true)}`
      : x.promo === 'feewaived' ? `${line(esc(entryLabel(x)), C.peso(x.contrib))}${x.bounty ? line('Bounty', C.peso(x.bounty)) : ''}${line('Registration Fee', 'WAIVED (' + C.peso(x.discount) + ')')}${line('TOTAL', C.peso(x.amount), true)}`
      : x.promo === 'dress' ? `${line('List price', C.peso(x.list_price))}${line(esc(promoNote(x)), '−' + C.peso(x.list_price - x.amount))}${line('Prize pool', C.peso(x.contrib))}${line('TOTAL', C.peso(x.amount), true)}`
      : x.promo === 'special' ? `${line('List price', C.peso(x.list_price))}${line('Special price', '−' + C.peso(x.discount))}${line('TOTAL', C.peso(x.amount), true)}`
      : `${line(esc(entryLabel(x)), C.peso(x.contrib))}${x.bounty ? line('Bounty', C.peso(x.bounty)) : ''}${line('Registration Fee', C.peso(x.fee || 0))}${line('TOTAL', C.peso(x.amount), true)}`}
    ${x.promo === 'dress' ? `<div class="pf"><b>${esc(promoNote(x).toUpperCase())}</b></div>` : x.promo ? `<div class="pf"><b>${x.promo === 'feewaived' ? 'FEE WAIVED' : 'SPECIAL PRICE'}</b> · ${esc(promoNote(x))} · approved by ${esc(x.approved_by)}</div>` : ''}${line('Paid in', x.method === 'ticket' && ticketIds(x) ? 'Ticket · ' + esc(ticketIds(x)) : paidIn)}
    <div class="hr"></div>${line('Received by', esc(x.actor || S.user))}${line('Date', when(x.at))}<div class="pw" style="margin-top:1.2mm">Please show the Dealer this copy at the table</div><div class="pf">Keep this copy at the table · No Refund · Good Luck!</div></div>`;
}
// Prize receipt: everything the place wins (prize item, cash, ticket), signed by the player and returned to the Cage.
// Only cash is printed with an amount: the value of a ticket or an item stays in the system (owner, 22 Dec 2026).
const prizeName = (t) => (!t.note || /^(Ticket|Prize) ₱[\d,]+$/.test(t.note) ? 'Tournament Ticket' : t.note);
function prizeSlip(x, e, again) {
  const rows = (S.data.summary && S.data.summary.payouts && S.data.summary.payouts.rows) || [], row = e && e.place ? rows[e.place - 1] || {} : {};
  // The non-cash prizes are the last part of the note; what is left before them is the note typed for the place.
  const prizes = row.prizes || [], tail = prizes.map((p) => p.note).join(' + '), full = String(row.note || '');
  const typed = tail && full.endsWith(tail) ? full.slice(0, full.length - tail.length).replace(/ \+ $/, '') : full;
  const items = [typed && { note: typed }, ...prizes.filter((p) => p.kind === 'item')].filter(Boolean);
  const tks = (S.data.prize_tickets || []).filter((t) => t.prize_tx_id === x.id), due = prizes.filter((p) => p.kind === 'ticket');
  const tickets = tks.length ? tks : due;
  const pay = x.method === 'chips' ? 'Chips' : 'Cash';
  const idText = x.card_uid ? 'Member card ✓ …' + esc(x.card_uid.slice(-4)) : x.approved_by ? (e && e.member_no ? 'No card · approved by ' + esc(x.approved_by) : 'ID checked by ' + esc(x.approved_by)) : '';
  return `<div class="slip">${head()}${reprintMark(again)}<div class="pt">PRIZE RECEIPT</div>${line('No. T' + S.tid + '-' + x.id, when(x.at))}
    <div class="pw">${e ? esc(e.name) + (e.member_no ? ' · #' + esc(e.member_no) : e.id ? ' (guest ' + gcode(e) + ')' : '') : ''}</div>
    <div class="pk">${e && e.place ? `${placeText(e).toUpperCase()} PLACE <span class="pkn">${placeText(e)} / ${totalEntries()}</span>` : 'PRIZE'}</div><div class="hr"></div>
    ${items.map((t) => line(esc(t.note), '', true)).join('')}
    ${x.amount || !items.length && !tickets.length ? line(pay, C.peso(x.amount), true) : ''}
    ${tickets.map((t) => `${line(esc(prizeName(t)), '', true)}${t.serial ? `<div class="pf">Ticket ID <b>${esc(t.serial)}</b> · valid until ${esc(t.valid_to)}</div>` : ''}`).join('')}
    ${x.note ? `<div class="pf">DEAL / SPECIAL: ${esc(x.note)} (list ${C.peso(x.list_price)})</div>` : ''}<div class="hr"></div>
    ${line('Identity', idText)}${line('Cashier', esc(x.actor || S.user))}
    <div class="sig">Player signature — I received the prizes above</div><div class="pf"><b>Player: sign and return this receipt to the Cage</b></div><div class="pf">CAGE COPY</div></div>`;
}
// All Buy-ins + Re-Entries of the tournament (not cancelled): the field size printed next to the place (1st / 130).
const totalEntries = () => S.data.tx.filter((t) => (t.kind === 'buyin' || t.kind === 'rebuy') && !t.voided).length;
// How many Buy-ins + Re-Entries so far, this one included (the 11th entry = Entry Count 11). Add-ons are not counted.
const playerCount = (x) => x.pcount ?? (x.kind === 'buyin' || x.kind === 'rebuy' ? S.data.tx.filter((t) => (t.kind === 'buyin' || t.kind === 'rebuy') && !t.voided && t.id <= x.id).length : 0);
const countText = (x) => { const n = playerCount(x); return n ? 'Entry Count ' + n : ''; };
// This player's Re-Entry number in this tournament (Re-Entry 1, 2, 3 …), this one included.
const reEntryNo = (x) => { if (x.reno) return x.reno; const E = S.data.entries, me = E.find((y) => y.id === x.entry_id); if (!me) return 0;
  const same = (t) => { const o = E.find((y) => y.id === t.entry_id); return o && (me.member_no ? o.member_no === me.member_no : o.id === me.id || o.name === me.name); };
  return S.data.tx.filter((t) => t.kind === 'rebuy' && !t.voided && t.id <= x.id && same(t)).length; };
const entryLabel = (x) => KINDX(x) + (x.kind === 'rebuy' && reEntryNo(x) ? ' ' + reEntryNo(x) : '');
// Ticket serial(s) from the money record's note ("Ticket 26-12-001-A (presale) + cash ₱500").
const ticketIds = (x) => { const m = String(x.note || '').split(' · ').find((p) => /^Ticket /.test(p)); return m ? m.replace(/Ticket /g, '').replace(/ \(presale\)/g, '') : ''; };
const reprintMark = (on) => (on ? `<div class="rp">REPRINT · ${when(Math.floor(now() / 1000))}</div>` : '');
// Table / Seat / Chips boxes. No seat yet (waiting list) = TBA, the Floor seats the player later.
function seatBoxes(e, x, big) {
  const seated = e && e.status === 'active' && e.tbl, wait = !e || e.status === 'waiting';
  const bx = (l, v, c) => `<div class="bx${c ? ' ' + c : ''}"><div class="bl">${l}</div><div class="bv">${v}</div></div>`;
  // Add-on / Double Add-on: chips only, no table or seat.
  if (x.kind === 'addon') return `<div class="boxes${big ? ' big' : ''}">${bx('Chips', C.fmt(x.chips), 'ch')}</div>`;
  return `<div class="boxes${big ? ' big' : ''}">${bx('Table', seated ? esc(e.tbl) : wait ? 'TBA' : '—')}${bx('Seat', seated ? e.seat : '—')}${bx('Chips', C.fmt(x.chips), 'ch')}</div>`
    + (wait ? `<div class="pf"><b>TBA = TO BE ASSIGNED</b>${e && e.status === 'waiting' ? ' · Waiting list #' + waitNo(e) : ''} · Ask the Floor or Staff</div>` : '');
}
// The Dealer's copy: the player hands it to the Dealer for the chips; the Dealer returns it to the Cage.
function dealerSlip(e, x, again, y) {
  const L = S.data.config.levels, at = clockNow();
  x = x || { id: 0, kind: 'buyin', chips: S.data.config.buyin.stack, at: Math.floor(now() / 1000) };
  return `<div class="slip">${head()}${reprintMark(again)}<div class="pt">DEALER'S COPY</div><div class="pk">${esc(entryLabel(x).toUpperCase())}${y ? ' + ' + esc(entryLabel(y).toUpperCase()) : ''}</div>
    <div class="pn">${esc(nick(e))}</div><div class="pf">${e.member_no ? '#' + esc(e.member_no) : e.id ? 'Guest ' + gcode(e) : 'Guest'}</div>${seatBoxes(e, x, true)}
    <div class="pw" style="margin-top:1.5mm">Please hand this to the Dealer to get your chips</div><div class="hr"></div>
    <div class="pl b"><span>No. T${S.tid}-${x.id}${y ? ' + ' + y.id : ''}</span><span>${countText(x)}</span></div>
    <div class="pf">${at.started ? esc(C.itemLabel(L, at.idx)) + ' · ' + esc(C.blindsText(L[at.idx])) + ' · ' : ''}${when(x.at)}</div><div class="pf"><b>Dealer: return this copy to the Cage</b></div></div>`;
}
function printSlips(html) {
  if (!html) return;
  const box = $('print');
  box.innerHTML = html; box.hidden = false;
  // Measure each slip and give it a page that tall (+2 mm), so the printer does not feed much blank paper.
  // The page must stay taller than it is wide (at least 82 mm): Chrome turns a page wider than tall
  // into landscape and prints the slip sideways on the 80 mm roll.
  const mm = (px) => Math.max(82, Math.ceil(px * 25.4 / 96) + 2);
  const css = [...box.querySelectorAll('.slip')].map((el, i) => `#print .slip:nth-child(${i + 1}){page:slip${i}}@page slip${i}{size:80mm ${mm(el.getBoundingClientRect().height)}mm;margin:0}`).join('');
  let st = $('print-pages'); if (!st) { st = document.createElement('style'); st.id = 'print-pages'; document.head.appendChild(st); }
  st.textContent = css;
  setTimeout(() => { window.print(); setTimeout(() => { box.hidden = true; }, 300); }, 50);
}
// After a buy-in / rebuy / add-on: the money record and the player's seat from the fresh data.
function slipsFor(r, mode, again) {
  const d = S.data, e = r.seat ? d.entries.find((y) => y.status === 'active' && y.tbl === r.seat.table && y.seat === r.seat.seat) : r.waiting ? waitList()[r.waiting - 1] : d.entries.find((y) => y.id === r.entry_id);
  const x = e && d.tx.filter((t) => t.entry_id === e.id && t.kind === r.action && !t.voided).pop();
  let html = '';
  // Buy-in / Re-Entry + Add-on in one press: one Player's copy each, and one Dealer's copy with all the chips.
  const y = r.addon && x ? d.tx.filter((t) => t.entry_id === e.id && t.kind === 'addon' && !t.voided).pop() : null;
  if (y) {
    if (mode === 'both' || mode === 'receipt') html += receiptSlip(x, e, again) + receiptSlip(y, e, again);
    if (mode === 'both' || mode === 'seat') html += dealerSlip(e, { ...x, reno: reEntryNo(x), pcount: playerCount(x), chips: x.chips + y.chips }, again, y);
    return html;
  }
  if (x && (mode === 'both' || mode === 'receipt')) html += receiptSlip(x, e, again);
  if (e && (r.seat || r.waiting || (r.action === 'addon' && e.status === 'active')) && (mode === 'both' || mode === 'seat')) html += dealerSlip(e, x, again);
  return html;
}
function reprint(txId, what) {
  const x = S.data.tx.find((t) => t.id === txId), e = x && S.data.entries.find((y) => y.id === x.entry_id);
  if (!x) return;
  if (what === 'seat' && e) { if (confirm("Reprint the Dealer's copy?\nIt is marked REPRINT. Give it only if the first one was lost — the Dealer gives chips for it.")) printSlips(dealerSlip(e, x, true)); return; }
  printSlips(receiptSlip(x, e, x.kind === 'bounty' ? 'Copy' : true));
}

/* ---------------- start ---------------- */
async function start() {
  if (!S.token) { render(); return; }
  try { const me = await api('/me'); S.user = me.user || ''; S.role = me.role || ''; sessionStorage.setItem(KEY, S.token); } catch { return; }
  await route();
}
// Every 3 seconds during a tournament; every 15 when it is over; not at all while the Cage shows another tab (saves Cloudflare use).
const shown = () => { if (document.hidden) return false; try { return !EMBED || !window.frameElement || window.frameElement.getClientRects().length > 0; } catch { return true; } };
let polledAt = 0;
setInterval(() => {
  if (!S.token || !S.tid || !shown()) return;
  const over = S.data && S.data.tourney.id === S.tid && ['finished', 'cancelled'].includes(S.data.tourney.status);
  if (Date.now() - polledAt < (over ? 14500 : 0)) return;
  polledAt = Date.now(); loadT().catch(() => {});
}, 3000);
setInterval(() => { if (!document.hidden && S.token && S.route.page === 'lobby') loadList().catch(() => {}); }, 20000);
setInterval(() => { if (!document.hidden && S.token && S.route.page === 'lobby' && !EMBED) loadSum(); }, 120000);
// The Cage page forwards card taps to this frame when its Tournament tab is open.
window.addEventListener('message', (e) => { if (e.origin === location.origin && e.data && e.data.type === 'everest-card' && S.tid && S.route.view === 'cage') cardTap(e.data.uid); });
setInterval(() => { if (EMBED && !document.hidden && S.token) loadList().then(() => { if (!S.tid) embedRoute(); }).catch(() => {}); }, 30000);
start();
