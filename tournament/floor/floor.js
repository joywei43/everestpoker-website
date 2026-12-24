// Everest Floor (phone): the clock, pop-up alerts (balance, break, final table, chip race, bubble, ITM, new players),
// and every table to bust or move players with one hand. Same API and rules as the Tournament Director.
import * as C from '../core.js';

const API = (window.EVEREST_API_URL || 'https://everest-waiting-api.drumsjw47.workers.dev').replace(/\/$/, '');
const store = { get: (k) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch {} }, del: (k) => { try { localStorage.removeItem(k); } catch {} } };
const S = {
  token: store.get('floor-token') || sessionStorage.getItem('tourney-token') || '', user: '', role: '',
  tid: Number(new URLSearchParams(location.search).get('t')) || Number(store.get('floor-tid')) || null,
  list: null, data: null, skew: 0, tab: 'tables', open: new Set(), sheet: null, multi: false, picked: [], balance: null, plan: null, pop: null, q: '',
  seen: new Set(JSON.parse(store.get('floor-seen') || '[]')), first: true,
};
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const baseNick = (e) => e.nick || String(e.name || '').split(' ')[0] || 'Player';
let enoFor = null, enoMap = new Map();
const nick = (e) => { if (S.data && enoFor !== S.data.entries) { enoFor = S.data.entries; enoMap = C.entryNumbers(S.data.entries); } return baseNick(e) + C.entryTag(enoMap.get(e.id) || 1); };
const now = () => Date.now() + S.skew;
const readOnly = () => S.role === 'senior' || S.role === 'dealer';

async function api(path, method = 'GET', body) {
  const res = await fetch(API + path, { method, headers: { 'Content-Type': 'application/json', ...(S.token ? { Authorization: 'Bearer ' + S.token } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const d = await res.json().catch(() => ({}));
  if (res.status === 401) { S.token = ''; store.del('floor-token'); render(); throw new Error('Please sign in again.'); }
  if (!res.ok) throw new Error(d.error || 'Error ' + res.status);
  return d;
}
let toastT;
function toast(text, bad) {
  document.querySelectorAll('.toast').forEach((x) => x.remove());
  const el = document.createElement('div'); el.className = 'toast' + (bad ? ' bad' : ''); el.textContent = text; document.body.appendChild(el);
  clearTimeout(toastT); toastT = setTimeout(() => el.remove(), bad ? 6000 : 3000);
}
// After a bust: a big UNDO bar for 60 seconds, in case the wrong player was tapped.
let undoT;
function offerUndo(r, ids) {
  if (!r) return;
  S.undo = { ids, until: Date.now() + 60000 }; render();
  clearTimeout(undoT); undoT = setTimeout(() => { S.undo = null; render(); }, 60000);
}
function undoBar() {
  const u = S.undo; if (!u || Date.now() > u.until || !S.data) return '';
  const names = u.ids.map((id) => S.data.entries.find((e) => e.id === id)).filter((e) => e && e.status === 'busted');
  if (!names.length) return '';
  return `<div style="position:fixed;left:10px;right:10px;bottom:calc(140px + env(safe-area-inset-bottom));z-index:40;display:flex;gap:8px;align-items:center;background:#3a1418;border:2px solid #E5484D;border-radius:14px;padding:10px 12px;box-shadow:0 6px 24px rgba(0,0,0,.5)">
    <div style="flex:1;font-size:15px"><b>${names.map((e) => esc(nick(e))).join(', ')} out</b><div class="sub" style="font-size:12px">Wrong player? UNDO puts them back in the same seat.</div></div>
    <button class="btn" style="background:#E5484D;color:#fff;font-weight:800;font-size:17px;padding:12px 18px" data-act="undo-last">UNDO</button><button class="btn" style="padding:12px 10px" data-act="undo-x">✕</button></div>`;
}
async function act(sub, body, ok) {
  if (readOnly()) { toast('This account is read only.', true); return null; }
  try { const r = await api(`/tournament/${S.tid}/${sub}`, 'POST', body || {}); if (ok) toast(ok); await load(); return r; }
  catch (e) { toast(e.message, true); await load().catch(() => {}); return null; }
}
async function load() {
  if (!S.tid) { S.list = await api('/tournament'); render(); return; }
  const t0 = Date.now(), d = await api('/tournament/' + S.tid);
  S.skew = d.serverNow - Math.round((t0 + Date.now()) / 2); S.data = d;
  checkAlerts(); render();
}

/* ---------- alerts: pop up once each ---------- */
function alerts() {
  const d = S.data;
  return C.floorAlerts({ cfg: d.config, status: d.tourney.status, remaining: d.summary.remaining, paid: d.summary.payouts.places, advice: d.advice, events: d.events, day: d.tourney.day, now: now() }, C.clockAt(d.config.levels, d.clock, now()));
}
let audio = null;
function buzz(strong) {
  try { navigator.vibrate && navigator.vibrate(strong ? [250, 120, 250, 120, 250] : [120]); } catch {}
  try {
    audio = audio || new (window.AudioContext || window.webkitAudioContext)();
    const n = strong ? 3 : 1;
    for (let i = 0; i < n; i++) { const o = audio.createOscillator(), g = audio.createGain(), t = audio.currentTime + i * 0.3; o.frequency.value = strong ? 880 : 660; o.connect(g); g.connect(audio.destination); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.3, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.22); o.start(t); o.stop(t + 0.25); }
  } catch {}
}
function checkAlerts() {
  const list = alerts(), fresh = list.filter((a) => !S.seen.has(a.id));
  if (S.first) { // opening the page: old "new player" notes are not news
    for (const a of fresh) if (a.kind === 'seat') S.seen.add(a.id);
    S.first = false;
  }
  for (const a of list.filter((x) => !S.seen.has(x.id))) {
    S.seen.add(a.id);
    if (a.kind === 'seat') { const fromWl = a.title === 'From the waiting list'; toast(a.title + ' · ' + a.text); buzz(fromWl); continue; }
    if (!S.pop) { S.pop = a; buzz(a.level === 'act'); }
  }
  store.set('floor-seen', JSON.stringify([...S.seen].slice(-300)));
}

/* ---------- views ---------- */
function render() {
  const root = $('root');
  if (!S.token) { root.innerHTML = loginView(); $('lf').onsubmit = login; return; }
  if (!S.tid) { root.innerHTML = pickView(); return; }
  if (!S.data) { root.innerHTML = '<div class="login sub">Loading…</div>'; return; }
  const d = S.data, act = d.entries.filter((e) => e.status === 'active'), live = alerts().filter((a) => a.kind !== 'seat');
  root.innerHTML = `${topBar()}${d.config.test ? '<div style="background:#E8A317;color:#1a1200;font-weight:700;text-align:center;padding:4px;font-size:13px">TEST TOURNAMENT · practice 測試用</div>' : ''}<main>${S.tab === 'tables' ? tablesView(act, live) : S.tab === 'alerts' ? alertsView(live) : S.tab === 'out' ? outView() : playersView()}</main>${undoBar()}
    <nav class="bot">${[['tables', '▦', 'Tables'], ['alerts', '!', 'Alerts'], ['out', '✕', 'Out'], ['players', '☰', 'Players']].map(([k, i, l]) => `<button data-act="tab" data-k="${k}" class="${S.tab === k ? 'on' : ''}"><b>${i}</b>${l}${k === 'alerts' && live.length ? `<span class="badge">${live.length}</span>` : ''}</button>`).join('')}</nav>
    ${sheetView()}${S.pop ? popView(S.pop) : ''}`;
  tick();
}
function topBar() {
  const d = S.data, s = d.summary;
  return `<div class="top"><div class="r1"><span class="tn">${esc(d.tourney.name)}</span>${d.config.h4h ? `<button class="pill red" data-act="hand" style="border:none">H4H · hand done −${d.config.h4hMinutes} min</button>` : ''}<span class="pill" data-k="reg"></span><button class="pill" data-act="switch" style="border:none">Switch</button></div>
    <div class="r2"><span class="lv" data-k="lv"></span><span class="bl" data-k="bl"></span><span class="tm" data-k="tm"></span></div>
    <div class="r3"><span>Left <b>${s.remaining}</b>${s.waiting ? ` <small>(${s.waiting} wait)</small>` : ''}</span><span>Entries <b>${s.entries}</b></span><span>Avg <b>${C.fmt(s.avg)}</b></span><span>Paid <b>${s.payouts.places}</b></span><span>Next <b data-k="nx"></b></span></div></div>`;
}
function tick() {
  if (!S.data) return;
  const L = S.data.config.levels, at = C.clockAt(L, S.data.clock, now()), it = L[at.idx], nx = L[at.idx + 1];
  const set = (k, v) => document.querySelectorAll(`[data-k="${k}"]`).forEach((el) => { if (el.textContent !== v) el.textContent = v; });
  set('lv', C.clockLabel(L, at)); set('bl', at.pre ? 'Level 1 · ' + C.blindsText(it) : it.type === 'break' ? (it.chipRace ? 'BREAK · race ' + it.chipRace : 'BREAK') : `${C.fmt(it.sb)}/${C.fmt(it.bb)}${it.ante ? '/' + C.fmt(it.ante) : ''}`);
  set('tm', S.data.tourney.status === 'finished' ? 'END' : C.mmss(at.remaining)); set('nx', nx ? (nx.type === 'break' ? `Break${nx.chipRace ? ' (race ' + nx.chipRace + ')' : ''}` : C.blindsText(nx)) : '—');
  const reg = S.data.tourney.status !== 'finished' && C.regOpen(L, S.data.config, at);
  set('reg', reg ? 'Reg ' + (at.started ? C.mmss(C.lateRegLeft(L, S.data.config, at)) : 'open') : 'Reg closed');
  document.querySelectorAll('[data-k="tm"]').forEach((el) => el.classList.toggle('paused', !at.running));
}
setInterval(tick, 500);

// Floor may play a table 10-handed instead of a 9/1 split: the lone new player takes Seat 10.
function tenBtn(a) {
  const from = S.data.config.tables.find((t) => t.name === a.from), lone = S.data.entries.filter((e) => e.status === 'active' && e.tbl === a.to);
  return from && from.seats === 9 && lone.length === 1 ? `<button class="btn wide" data-act="tenseat" data-t="${esc(a.from)}" data-pull="${lone[0].id}">Play 10-handed · ${esc(nick(lone[0]))} to ${esc(a.from)} Seat 10</button>` : '';
}
function nineNotes() {
  const act = S.data.entries.filter((e) => e.status === 'active');
  return S.data.config.tables.filter((t) => t.open && t.seats === 10 && !act.some((e) => e.tbl === t.name && e.seat === 10))
    .map((t) => `<div class="alert info"><b>${esc(t.name)} Seat 10 is empty</b><p>Back to 9 seats?</p><button class="btn wide" data-act="tenseat" data-t="${esc(t.name)}" data-n="9">${esc(t.name)} back to 9 seats</button></div>`).join('');
}
function alertCard(a) {
  const btn = {
    balance: a.data && a.data.count > 1
      ? `<button class="btn gold wide" data-act="balance" data-from="${esc(a.data.from)}" data-to="${esc(a.data.to)}" data-seat="${a.data.seat}" data-seats="${a.data.seats.join(',')}" data-count="${a.data.count}">Split now · tap the big blind on ${esc(a.data.from)}</button><button class="btn wide" data-act="pop-ok">Wait · more buy-ins coming</button>${a.data.after[1] - a.data.count <= 3 ? `<button class="btn wide" data-act="hold" data-t="${esc(a.data.to)}">Don't open ${esc(a.data.to)} · player waits</button>` : ''}${tenBtn(a.data)}`
      : `<button class="btn gold wide" data-act="balance" data-from="${esc(a.data && a.data.from)}" data-to="${esc(a.data && a.data.to)}" data-seat="${a.data && a.data.seat}">Choose the player on ${esc(a.data && a.data.from)}</button>`,
    break: `<button class="btn gold wide" data-act="plan" data-k="break" data-t="${esc(a.data && a.data.table)}">Draw new seats for ${esc(a.data && a.data.table)}</button>`,
    final: `<button class="btn gold wide" data-act="plan" data-k="final" data-t="${esc(a.data && a.data.table)}">Draw final table seats</button>`,
    close: `<button class="btn wide" data-act="close" data-t="${esc(a.data && a.data.table)}">Close ${esc(a.data && a.data.table)}</button>`,
    bubble: S.data.config.h4h ? '' : '<button class="btn red wide" data-act="h4h">Start hand-for-hand</button>',
    hold: C.clockAt(S.data.config.levels, S.data.clock, now()).hold ? '<button class="btn gold wide" data-act="regresume">All done · Resume</button>' : '',
    itm: S.data.config.h4h ? '<button class="btn wide" data-act="h4h">Turn hand-for-hand off</button>' : '',
  }[a.kind] || '';
  return `<div class="alert ${a.level === 'act' ? 'act' : ''}"><b>${esc(a.title)}</b><p>${esc(a.text)}</p>${btn}</div>`;
}
function popView(a) {
  return `<div class="pop"><div class="box"><b>${esc(a.title)}</b><p>${esc(a.text)}</p><div class="stack">${alertCard(a).match(/<button[\s\S]*<\/button>/) ? alertCard(a).match(/<button[\s\S]*<\/button>/)[0].replace('class="btn', 'data-pop="1" class="btn') : ''}<button class="btn wide" data-act="pop-ok">OK</button></div></div></div>`;
}
function alertsView(live) {
  return (S.plan ? planView() : '') + (live.map(alertCard).join('') || '<div class="sub" style="padding:20px;text-align:center">Nothing to do right now.</div>') +
    `<div class="stack">${S.data.config.h4h ? `<button class="btn gold wide" data-act="hand" style="min-height:58px;font-size:18px">Hand finished · −${S.data.config.h4hMinutes} min</button>` : ''}<button class="btn wide ${S.data.config.h4h ? 'red' : ''}" data-act="h4h">${S.data.config.h4h ? 'Hand-for-hand is ON · turn off' : 'Start hand-for-hand'}</button></div>`;
}
function planView() {
  const p = S.plan, ents = new Map(S.data.entries.map((e) => [e.id, e]));
  return `<div class="alert act"><b>${p.why === 'final' ? 'Final table · ' + esc(p.table) : 'Break ' + esc(p.table)} — new seats</b>
    ${p.moves.slice().sort((a, b) => a.table.localeCompare(b.table) || a.seat - b.seat).map((m) => `<div style="padding:4px 0"><b style="display:inline">${esc(nick(ents.get(m.id)))}</b> <span class="sub">${esc(m.from.table)}#${m.from.seat}</span> → <b style="display:inline;color:var(--gold)">${esc(m.table)} · ${m.seat}</b></div>`).join('')}
    <div class="stack"><button class="btn gold wide" data-act="plan-go">Confirm — move everyone</button><div class="grid2"><button class="btn" data-act="plan" data-k="${p.why}" data-t="${esc(p.table)}">Draw again</button><button class="btn" data-act="plan-x">Cancel</button></div></div></div>`;
}
// The player who is big blind next and the players to their left, to the free seats in seat order.
function balanceMoves(bal, e) {
  const on = S.data.entries.filter((x) => x.status === 'active' && x.tbl === bal.from).map((x) => ({ id: x.id, seat: x.seat }));
  return C.nextFromBB(on, e.seat, bal.count || 1).map((p, i) => ({ id: p.id, from: p.seat, table: bal.to, seat: bal.seats && bal.seats.length ? bal.seats[i] : bal.seat }));
}
const nextClosed = () => S.data.config.tables.find((t) => !t.open);
const waitList = () => S.data.entries.filter((e) => e.status === 'waiting').sort((a, b) => a.id - b.id);
function waitView() {
  const W = waitList();
  const nc = nextClosed();
  return W.length ? `<div class="alert info" style="border-color:var(--gold)"><b>Waiting list · ${W.length}</b><p>All seats are taken. The next free seat goes to #1 automatically.</p>${W.map((e, i) => `<div style="padding:3px 0"><b>${i + 1}.</b> ${esc(nick(e))} <small class="sub">${esc(e.member_no || 'guest')}</small></div>`).join('')}${nc ? `<button class="btn gold wide" data-act="opentable" data-t="${esc(nc.name)}" style="margin-top:8px">Open ${esc(nc.name)} · seat the waiting list</button>` : ''}</div>` : '';
}
// One player left: Champion (finish the tournament) in place of OUT.
const champion = () => C.championOf(S.data.entries, S.data.config, C.clockAt(S.data.config.levels, S.data.clock, now()), S.data.tourney.status);
const championBtn = (e) => (readOnly() ? '' : `<button class="btn gold wide" data-act="champion" data-id="${e.id}" style="font-size:19px;min-height:58px">🏆 Champion · Finish</button>`);
function championCard() {
  const e = champion(); if (!e) return '';
  return `<div class="alert act"><b>🏆 ${esc(nick(e))} is the last player left</b><p>Finish the tournament to make them the Champion. The prizes are paid at the Cage.</p>${championBtn(e)}</div>`;
}
function tablesView(act, live) {
  const d = S.data, cfg = d.config, open = cfg.tables.filter((t) => t.open);
  const map = new Map(open.map((t) => [t.name, new Map()]));
  for (const e of act) if (map.has(e.tbl)) map.get(e.tbl).set(e.seat, e);
  const top = live.filter((a) => a.level === 'act').slice(0, 1).map(alertCard).join('');
  const bal = S.balance;
  return `${championCard()}${S.plan ? planView() : top}${nineNotes()}${waitView()}
    ${bal ? `<div class="alert act"><b>Tap the player on ${esc(bal.from)} who is big blind next</b><p>${bal.count > 1 ? `They and the next ${bal.count - 1} players to their left move to ${esc(bal.to)} (seats ${bal.seats.join(', ')}).` : `They move to ${esc(bal.to)} seat ${bal.seat}.`}</p><button class="btn wide" data-act="balance-x">Cancel</button></div>` : ''}
    <div style="display:flex;gap:8px;margin-bottom:10px"><button class="btn ${S.multi ? 'red' : ''}" data-act="multi" style="flex:1">${S.multi ? `Same hand: ${S.picked.length} chosen` : 'Several out (same hand)'}</button>${S.multi ? '<button class="btn" data-act="multi-x">Cancel</button>' : ''}</div>
    ${S.multi && S.picked.length ? `<div class="grid2" style="margin-bottom:10px"><button class="btn red" data-act="bust-multi" data-tie="1" ${S.picked.length > 1 ? '' : 'disabled'}>Out · share places</button><button class="btn red" data-act="bust-multi" data-tie="0">Out in tap order</button></div>` : ''}
    ${open.map((t) => {
      const seats = map.get(t.name), on = S.open.has(t.name) || (bal && bal.from === t.name) || open.length <= 2;
      return `<div class="tbl ${bal && bal.from === t.name ? 'src' : ''} ${bal && bal.to === t.name ? 'dst' : ''}"><h3 data-act="toggle" data-t="${esc(t.name)}">${esc(t.name)} <span class="sub" style="font-size:16px;font-family:'IBM Plex Sans'">${seats.size}/${t.seats} ${on ? '▴' : '▾'}</span></h3>
        ${on ? Array.from({ length: t.seats }, (_, i) => { const n = i + 1, e = seats.get(n);
          if (!e) return `<div class="srow empty"><span class="n">${n}</span><span class="p">—</span></div>`;
          return `<button class="srow ${S.picked.includes(e.id) ? 'picked' : ''} ${S.sheet && S.sheet.id === e.id ? 'sel' : ''}" data-act="player" data-id="${e.id}"><span class="n">${n}</span><span class="p"><b>${esc(nick(e))}</b><small>${esc(e.member_no || 'guest')}${(() => { const t = C.extrasText(C.extrasByEntry(S.data.tx, S.data.entries).get(e.id), S.data.config.rebuy.label); return t ? ' · ' + esc(t) : ''; })()}</small></span></button>`; }).join('') + (readOnly() ? '' : `<button class="btn wide" style="margin-top:6px;font-size:14px" data-act="tenseat" data-t="${esc(t.name)}" data-n="${t.seats === 10 ? 9 : 10}">${t.seats === 10 ? esc(t.name) + ' back to 9 seats' : esc(t.name) + ' · play 10-handed (open Seat 10)'}</button>`) : ''}</div>`; }).join('')}`;
}
function outView() {
  const out = S.data.entries.filter((e) => e.status === 'busted').sort((a, b) => (b.busted_at || 0) - (a.busted_at || 0));
  return out.map((e, i) => `<div class="out"><div style="flex:1"><b>${esc(nick(e))}</b> <span class="sub">${e.place ? (e.place_to && e.place_to !== e.place ? C.ordinal(e.place) + '–' + C.ordinal(e.place_to) : C.ordinal(e.place)) : 'during reg'} · ${esc(e.tbl || '')} seat ${e.seat || ''} · ${esc(e.busted_level)}</span></div>${i < 5 && !e.paid_at ? `<button class="btn" data-act="unbust" data-id="${e.id}">Undo</button>` : ''}</div>`).join('') || '<div class="sub" style="padding:20px;text-align:center">Nobody is out yet.</div>';
}
function playersView() {
  const q = S.q.trim().toLowerCase();
  const list = S.data.entries.filter((e) => e.status === 'active' && (!q || [e.name, e.nick, e.member_no].join(' ').toLowerCase().includes(q))).sort((a, b) => nick(a).localeCompare(nick(b)));
  return `<input class="f" id="q" placeholder="Find a player" value="${esc(S.q)}" style="margin-bottom:10px">${waitView()}${list.map((e) => `<button class="srow" data-act="player" data-id="${e.id}" style="border:1px solid var(--line);border-radius:12px;margin-bottom:6px"><span class="p"><b>${esc(nick(e))}</b><small>${esc(e.name)} · ${esc(e.member_no || 'guest')}</small></span><b>${esc(e.tbl)} · ${e.seat}</b></button>`).join('')}`;
}
function sheetView() {
  const sh = S.sheet; if (!sh) return '';
  const e = S.data.entries.find((x) => x.id === sh.id && x.status === 'active'); if (!e) return '';
  const cfg = S.data.config, act = S.data.entries.filter((x) => x.status === 'active');
  let body = '';
  if (sh.step === 'ko') {
    const out = sh.ids.map((id) => S.data.entries.find((x) => x.id === id)), rest = act.filter((x) => !sh.ids.includes(x.id));
    const same = rest.filter((x) => x.tbl === e.tbl), other = rest.filter((x) => x.tbl !== e.tbl);
    body = `<p class="sub">${out.map((x) => esc(nick(x))).join(', ')} out. <b>Who knocked them out?</b> The bounty (${C.peso(cfg.bounty.amount * out.length)}) goes to that player.</p>
      <div class="grid2">${same.map((x) => `<button class="btn gold" data-act="ko" data-by="${x.id}">${esc(nick(x))}<br><small>seat ${x.seat}</small></button>`).join('')}</div>
      ${other.length ? `<p class="sub">Other tables</p><div class="grid2">${other.map((x) => `<button class="btn" data-act="ko" data-by="${x.id}">${esc(nick(x))}<br><small>${esc(x.tbl)} · ${x.seat}</small></button>`).join('')}</div>` : ''}
      <div class="stack"><button class="btn wide" data-act="ko" data-by="">Not recorded</button><button class="btn wide" data-act="sheet-x">Cancel</button></div>`;
  } else if (sh.step === 'balance') {
    const mv = balanceMoves(S.balance, e), ents = new Map(S.data.entries.map((x) => [x.id, x]));
    body = `<p class="sub">${mv.length > 1 ? `<b>${esc(nick(e))}</b> is big blind next. These ${mv.length} players move:` : 'Move to balance the tables:'}</p>
      ${mv.map((m) => `<div style="padding:4px 0"><b style="display:inline">${esc(nick(ents.get(m.id)))}</b> <span class="sub">${esc(S.balance.from)}#${m.from}</span> → <b style="display:inline;color:var(--gold)">${esc(m.table)} · ${m.seat}</b></div>`).join('')}
      <div class="stack"><button class="btn gold wide" data-act="move-bal">Move ${mv.length > 1 ? mv.length + ' players' : esc(nick(e))}</button><button class="btn wide" data-act="sheet-x">Cancel</button></div>`;
  }
  else if (sh.step === 'table') body = `<p class="sub">Move to which table?</p><div class="grid3">${cfg.tables.filter((t) => t.open).map((t) => { const n = act.filter((x) => x.tbl === t.name).length; return `<button class="btn" data-act="move-table" data-t="${esc(t.name)}" ${n >= t.seats ? 'disabled' : ''}>${esc(t.name)}<br><small class="sub">${n}/${t.seats}</small></button>`; }).join('')}</div><div class="stack"><button class="btn wide" data-act="sheet-x">Cancel</button></div>`;
  else if (sh.step === 'seat') { const t = cfg.tables.find((x) => x.name === sh.table); body = `<p class="sub">${esc(sh.table)}: which seat?</p><div class="grid5">${Array.from({ length: t.seats }, (_, i) => i + 1).map((n) => { const o = act.find((x) => x.tbl === sh.table && x.seat === n); return `<button class="btn ${o ? '' : 'green'}" data-act="move" data-t="${esc(sh.table)}" data-s="${n}" data-why="manual" ${o ? 'disabled' : ''}>${n}</button>`; }).join('')}</div><div class="stack"><button class="btn wide" data-act="sheet-back">Back</button></div>`; }
  else if (S.data.tourney.status === 'finished') body = `<p class="sub">${e.place === 1 ? '🏆 Champion · ' : ''}The tournament is finished.</p><div class="stack"><button class="btn wide" data-act="sheet-x">Close</button></div>`;
  else if (champion()) body = `<div class="stack">${championBtn(e)}<button class="btn wide" data-act="sheet-x">Cancel</button></div>`;
  else body = `<div class="stack"><button class="btn red wide" data-act="bust" style="font-size:20px;min-height:58px">OUT (busted)</button><button class="btn blue wide" data-act="move-start">Move to another seat</button><button class="btn wide" data-act="sheet-x">Cancel</button></div>`;
  return `<div class="sheet-bg" data-act="sheet-bg"><div class="sheet" data-stop="1"><h4>${esc(nick(e))}</h4><div class="sub">${esc(e.name)} · ${esc(e.member_no || 'guest')} · <b>${esc(e.tbl)} seat ${e.seat}</b>${e.rebuys ? ` · ${e.rebuys} ${esc(cfg.rebuy.label.toLowerCase())}` : ''}</div>${body}</div></div>`;
}
function loginView() {
  return `<div class="login"><div class="cond" style="font-size:34px;color:var(--gold);font-weight:700;letter-spacing:.1em">EVEREST FLOOR</div>
    <form id="lf" style="margin-top:16px"><input class="f" id="un" placeholder="Username" autocomplete="username" style="margin-bottom:10px"><input class="f" id="pw" type="password" placeholder="Password" autocomplete="current-password">
    <div id="lerr" style="color:#ffb3b3;margin:8px 0"></div><button class="btn gold wide">Sign in</button></form></div>`;
}
function pickView() {
  const L = S.list;
  if (!L) return '<div class="login sub">Loading…</div>';
  const list = L.tournaments.filter((t) => t.status === 'running' || (t.status === 'setup' && t.day === L.today));
  return `<div class="login"><div class="cond" style="font-size:28px;color:var(--gold);font-weight:700">Which tournament?</div><div class="stack">${list.map((t) => `<button class="btn wide" data-act="pick" data-id="${t.id}" style="text-align:left">${t.test ? '<b style="color:#F2C14E">TEST · </b>' : ''}<b>${esc(t.name)}</b><br><small class="sub">${esc(t.day)}${t.start ? ' · ' + esc(t.start) : ''} · ${t.status} · ${t.remaining} playing</small></button>`).join('') || '<div class="sub">No tournament running.</div>'}
    <button class="btn wide" data-act="logout">Sign out</button></div></div>`;
}
async function login(e) {
  e.preventDefault(); $('lerr').textContent = '';
  try {
    const res = await fetch(API + '/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: $('un').value.trim(), password: $('pw').value }) });
    const d = await res.json(); if (!res.ok) throw new Error(d.error || 'Sign-in failed');
    S.token = d.token; store.set('floor-token', d.token); await start();
  } catch (x) { $('lerr').textContent = x.message; }
}

/* ---------- actions ---------- */
const H = {
  tab(b) { S.tab = b.dataset.k; render(); window.scrollTo(0, 0); },
  toggle(b) { const t = b.dataset.t; if (S.open.has(t)) S.open.delete(t); else S.open.add(t); render(); },
  player(b) {
    const id = Number(b.dataset.id), e = S.data.entries.find((x) => x.id === id);
    if (S.multi) { S.picked = S.picked.includes(id) ? S.picked.filter((x) => x !== id) : [...S.picked, id]; render(); return; }
    if (S.balance) { if (e.tbl !== S.balance.from) { toast(`Tap a player on ${S.balance.from}.`, true); return; } S.sheet = { id, step: 'balance' }; render(); return; }
    S.sheet = { id, step: '' }; render();
  },
  async champion(b) {
    const e = S.data.entries.find((x) => x.id === Number(b.dataset.id)); if (!e) return;
    if (!confirm(`${nick(e)} is the Champion. Finish the tournament?\nPlaces are final and the overlay (if any) goes to the cage books.`)) return;
    S.sheet = null; await act('finish', { champion: e.id }, `🏆 ${nick(e)} is the Champion · tournament finished`);
  },
  'sheet-x'() { S.sheet = null; render(); },
  'sheet-bg'(b, ev) { if (ev.target.closest('[data-stop]')) return; S.sheet = null; render(); },
  'sheet-back'() { S.sheet.step = 'table'; render(); },
  'move-start'() { S.sheet.step = 'table'; render(); },
  'move-table'(b) { S.sheet.step = 'seat'; S.sheet.table = b.dataset.t; render(); },
  async move(b) { const e = S.data.entries.find((x) => x.id === S.sheet.id); S.sheet = null; const why = b.dataset.why; if (why === 'balance') S.balance = null;
    await act('move', { moves: [{ id: e.id, table: b.dataset.t, seat: Number(b.dataset.s) }], why }, `${nick(e)} → ${b.dataset.t} seat ${b.dataset.s}`); },
  async bust() { const e = S.data.entries.find((x) => x.id === S.sheet.id);
    if (S.data.config.bounty && S.data.config.bounty.amount) { S.sheet = { id: e.id, step: 'ko', ids: [e.id], tie: false }; render(); return; }
    if (!confirm(`${nick(e)} (${e.tbl} seat ${e.seat}) is out?`)) return; S.sheet = null; offerUndo(await act('bust', { entry_ids: [e.id] }, `${nick(e)} out`), [e.id]); },
  async ko(b) { const sh = S.sheet; S.sheet = null; const by = Number(b.dataset.by) || undefined; offerUndo(await act('bust', { entry_ids: sh.ids, tie: sh.tie, by }, by ? 'Out · bounty to ' + nick(S.data.entries.find((x) => x.id === by)) : 'Out'), sh.ids); },
  multi() { S.multi = !S.multi; S.picked = []; S.sheet = null; render(); },
  'multi-x'() { S.multi = false; S.picked = []; render(); },
  async 'bust-multi'(b) { const tie = b.dataset.tie === '1', names = S.picked.map((id) => nick(S.data.entries.find((e) => e.id === id))).join(', ');
    if (!confirm(`${names} out${tie ? ' in the same hand (share places)' : ' in this order'}?`)) return; const ids = S.picked; S.picked = []; S.multi = false;
    if (S.data.config.bounty && S.data.config.bounty.amount) { S.sheet = { id: ids[0], step: 'ko', ids, tie }; render(); return; }
    offerUndo(await act('bust', { entry_ids: ids, tie }, 'Players out'), ids); },
  // One tap undo right after a bust (no question): the players go back to their seats.
  async 'undo-last'() {
    const u = S.undo; S.undo = null; render(); if (!u) return;
    for (const id of [...u.ids].reverse()) { const e = S.data.entries.find((x) => x.id === id); if (e && e.status === 'busted') await act('unbust', { entry_id: id }, `${nick(e)} back in · ${e.tbl} seat ${e.seat}`); }
  },
  'undo-x'() { S.undo = null; render(); },
  async unbust(b) { const e = S.data.entries.find((x) => x.id === Number(b.dataset.id)); if (confirm(`Put ${nick(e)} back in at ${e.tbl} seat ${e.seat}?`)) await act('unbust', { entry_id: e.id }, `${nick(e)} back in`); },
  async 'move-bal'() { const e = S.data.entries.find((x) => x.id === S.sheet.id), mv = balanceMoves(S.balance, e); S.sheet = null; S.balance = null;
    await act('move', { moves: mv.map((m) => ({ id: m.id, table: m.table, seat: m.seat })), why: 'balance' }, mv.length > 1 ? `${mv.length} players → ${mv[0].table}` : `${nick(e)} → ${mv[0].table} seat ${mv[0].seat}`); },
  balance(b) { S.pop = null; S.balance = { from: b.dataset.from, to: b.dataset.to, seat: Number(b.dataset.seat), seats: (b.dataset.seats || '').split(',').map(Number).filter(Boolean), count: Number(b.dataset.count) || 1 }; S.tab = 'tables'; S.open.add(b.dataset.from); render(); },
  async hold(b) { const t = b.dataset.t; if (!confirm(`Don't open ${t} yet? Its player(s) go on the waiting list (first in line) and get the next free seat.`)) return; S.pop = null; await act('holdtable', { table: t }, `${t} stays closed · player waits`); },
  async tenseat(b) {
    const t = b.dataset.t, n = Number(b.dataset.n) || 10, pull = Number(b.dataset.pull) || undefined, p = pull && S.data.entries.find((e) => e.id === pull);
    if (!confirm(n === 10 ? `${t} plays 10-handed (Seat 10 opens)?${p ? `\n${nick(p)} moves to ${t} Seat 10 now — no split.` : ''}` : `${t} back to 9 seats (Seat 10 closes)?`)) return;
    S.pop = null; await act('tableseats', { table: t, seats: n, pull }, n === 10 ? `${t} 10-handed` : `${t} back to 9 seats`);
  },
  async opentable(b) { const t = b.dataset.t; if (!confirm(`Open ${t} and seat the waiting list there?`)) return; await act('opentable', { table: t }, `${t} opened`); },
  'balance-x'() { S.balance = null; S.sheet = null; render(); },
  plan(b) {
    S.pop = null;
    const players = S.data.entries.filter((e) => e.status === 'active').map((e) => ({ id: e.id, table: e.tbl, seat: e.seat }));
    try { S.plan = { why: b.dataset.k, table: b.dataset.t, moves: b.dataset.k === 'final' ? C.finalPlan(S.data.config.tables, players, b.dataset.t) : C.breakPlan(S.data.config.tables, players, b.dataset.t) }; }
    catch (x) { toast(x.message, true); }
    S.tab = 'tables'; render(); window.scrollTo(0, 0);
  },
  'plan-x'() { S.plan = null; render(); },
  async 'plan-go'() { const p = S.plan; S.plan = null; await act('move', { moves: p.moves.map((m) => ({ id: m.id, table: m.table, seat: m.seat })), why: p.why, table: p.table }, p.why === 'final' ? 'Final table seats drawn' : `${p.table} broken`); },
  async close(b) { S.pop = null; await saveCfg({ tables: S.data.config.tables.map((t) => (t.name === b.dataset.t ? { ...t, open: false } : t)) }, `${b.dataset.t} closed`); },
  async h4h() { S.pop = null; const on = !S.data.config.h4h; await saveCfg({ h4h: on }, on ? 'Hand-for-hand ON · clock stopped' : 'Hand-for-hand OFF · clock running'); },
  async regresume() { S.pop = null; await act('clock', { action: 'start' }, 'Confirmed · clock running'); },
  async hand() { await act('clock', { action: 'hand', arg: Math.round(S.data.config.h4hMinutes * 60) }, `Hand finished · −${S.data.config.h4hMinutes} min`); },
  'pop-ok'() { S.pop = null; render(); },
  pick(b) { S.tid = Number(b.dataset.id); store.set('floor-tid', String(S.tid)); S.data = null; S.first = true; load().catch((e) => toast(e.message, true)); render(); },
  switch() { S.tid = null; S.data = null; store.del('floor-tid'); load().catch(() => {}); render(); },
  async logout() { try { await api('/logout', 'POST', {}); } catch {} S.token = ''; store.del('floor-token'); render(); },
};
async function saveCfg(patch, ok, log) {
  if (readOnly()) { toast('This account is read only.', true); return; }
  try { await api(`/tournament/${S.tid}/setup`, 'POST', { config: { ...S.data.config, ...patch }, log }); toast(ok); await load(); } catch (x) { toast(x.message, true); }
}
document.addEventListener('click', (ev) => {
  const b = ev.target.closest('[data-act]'); if (!b || b.disabled) return;
  if (b.dataset.act === 'sheet-bg' && ev.target !== b) return;
  const h = H[b.dataset.act]; if (!h) return;
  ev.preventDefault(); h(b, ev);
});
document.addEventListener('input', (ev) => { if (ev.target.id === 'q') { S.q = ev.target.value; const pos = ev.target.selectionStart; render(); const q = $('q'); if (q) { q.focus(); q.setSelectionRange(pos, pos); } } });

async function start() {
  if (!S.token) { render(); return; }
  try { const me = await api('/me'); S.user = me.user || ''; S.role = me.role || ''; } catch { return; }
  await load().catch((e) => toast(e.message, true));
}
// Every 3 seconds during a tournament, every 15 when it is over (saves Cloudflare use).
let polledAt = 0;
setInterval(() => {
  if (document.hidden || !S.token || S.sheet) return;
  const over = S.tid && S.data && ['finished', 'cancelled'].includes(S.data.tourney.status);
  if (Date.now() - polledAt < (over ? 14500 : 0)) return;
  polledAt = Date.now(); load().catch(() => {});
}, 3000);
document.addEventListener('visibilitychange', () => { if (!document.hidden && S.token) load().catch(() => {}); });
start();
