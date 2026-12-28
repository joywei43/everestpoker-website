// Tournaments: buy-ins at the cage (member card / member number), seats, eliminations, table moves, the blind clock,
// payouts, series points and each member's results. Rules live in ../tournament/core.js (shared with the pages).
//
// Public (no sign-in, for the TV):
//   GET  /tournament/public?id=<id>|latest
//   GET  /tournament/notify                 today's tournaments for the Telegram bot (no names)
// Staff:
//   GET  /tournament                       list (recent first) + series
//   GET  /tournament/summary               this week (Mon–Sun) and this month for the lobby (earnings for managers only)
//   POST /tournament/create                {name, day, series_id, config, copy_from?}
//   GET  /tournament/<id>                   everything for the director / cage / tables pages
//   POST /tournament/<id>/setup             {name?, day?, series_id?, config?}
//   POST /tournament/<id>/clock             {action, arg}
//   POST /tournament/<id>/register          {action:'buyin'|'rebuy'|'addon', member_no? | guest_name? | entry_id?, method}
//   POST /tournament/<id>/void              {tx_id, reason}
//   POST /tournament/<id>/bust              {entry_ids:[…] in the order they busted, tie}
//   POST /tournament/<id>/unbust            {entry_id}
//   POST /tournament/<id>/move              {moves:[{id, table, seat}], why}
//   POST /tournament/<id>/pay               {entry_id, method, amount?, note?}
//   POST /tournament/<id>/places            {order:[entry ids, winner first], approved_by}  (finished: correct the places from the paper sheet)
//   POST /tournament/<id>/finish            {order?:[entry ids, winner first]}
//   POST /tournament/<id>/reopen | /cancel | /delete
//   GET  /tournament/series                 · POST /tournament/series {id?, name, from_day, to_day, points}
//   GET  /tournament/leaderboard?series=<id>
//   GET  /tournament/member/<member_no>
//   POST /tournament/paper                 {tourney_id? | name, day, series_id?}, guarantee, rebuy, addon, players:[…]  (manager: a finished
//                                          tournament typed in from the paper sheet; money is NOT added to the cage books)
// Money goes into the cage books as cage entries (type tourney_in / tourney_out / tourney_adj), so the cage pouches and
// profit and loss include tournaments without typing anything twice.
import * as C from '../tournament/core.js';
import { auditStmt } from './audit.mjs';
import { str, normNo, displayName } from './members.mjs';
import { normSerial, ticketBySerial, useProblem, useStmts, unuseStmts, newSerials, insertTicket, isSerialClash, addDays, DEFAULT_DAYS, monthTickets, REASONS as TICKET_REASONS } from './tickets.mjs';

const all = async (s) => (await s.all()).results || [];
const isManager = (role) => role === 'admin' || role === 'master';
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const KIND_LABEL = { buyin: 'Buy-in', rebuy: 'Rebuy', addon: 'Add-on', payout: 'Prize paid', bounty: 'Bounty paid' };
const METHODS = ['cash', 'chips', 'ticket', 'free'];
const rand = () => crypto.getRandomValues(new Uint32Array(1))[0] / 4294967296;
const err = (message, status = 400) => Object.assign(new Error(message), { status });

// Cage business day: Manila time, the day changes at 12:00 noon (same rule as the cage page).
function cageDay(now) {
  const d = new Date((now + 8 * 3600) * 1000);
  if (d.getUTCHours() < 12) d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}
const manilaTime = (now) => new Date((now + 8 * 3600) * 1000).toISOString().slice(11, 16);
const manilaDay = (now) => new Date((now + 8 * 3600) * 1000).toISOString().slice(0, 10);

/* ---------------- loading and summary ---------------- */
async function load(env, id) {
  const t = await env.DB.prepare('SELECT * FROM tourneys WHERE id=?').bind(id).first();
  if (!t) throw err('Tournament not found.', 404);
  const entries = await all(env.DB.prepare('SELECT * FROM tourney_entries WHERE tourney_id=? ORDER BY id').bind(id));
  const tx = await all(env.DB.prepare('SELECT * FROM tourney_tx WHERE tourney_id=? ORDER BY id').bind(id));
  const cfg = C.cleanConfig(JSON.parse(t.config)), clock = JSON.parse(t.clock || '{}');
  // The clock pauses by itself in the last minute of late registration (see C.holdPending).
  clock.holdIdx = !cfg.regClosed && Number.isInteger(cfg.lateRegIdx) && cfg.lateRegIdx >= 0 ? cfg.lateRegIdx : -1;
  return { t, cfg, clock, entries, tx };
}

export function summarize(s, nowMs) {
  const live = s.tx.filter((x) => !x.voided);
  const count = (k) => live.filter((x) => x.kind === k).reduce((a, x) => a + C.units(x), 0); // a Double counts as 2
  const buyins = count('buyin'), rebuys = count('rebuy'), addons = count('addon');
  const entriesN = buyins + rebuys;
  const money = live.filter((x) => x.kind !== 'payout' && x.kind !== 'bounty');
  const contributions = money.reduce((a, x) => a + x.contrib, 0);
  const fees = money.reduce((a, x) => a + x.fee, 0);
  const chips = money.reduce((a, x) => a + x.chips, 0);
  const paidOut = live.filter((x) => x.kind === 'payout').reduce((a, x) => a + x.amount, 0);
  const bountyIn = live.reduce((a, x) => a + (x.kind !== 'payout' && x.kind !== 'bounty' ? x.bounty || 0 : 0), 0);
  const bountyPaid = live.filter((x) => x.kind === 'bounty').reduce((a, x) => a + x.amount, 0);
  const pool = C.prizePool(s.cfg.prize, contributions);
  const payouts = C.payoutList(s.cfg, entriesN, pool.pool);
  const active = s.entries.filter((e) => e.status === 'active' || e.status === 'waiting');
  const waiting = s.entries.filter((e) => e.status === 'waiting').length;
  const at = C.clockAt(s.cfg.levels, s.clock, nowMs);
  return {
    buyins, rebuys, addons, entries: entriesN, players: new Set(s.entries.filter((e) => e.status !== 'void').map((e) => e.member_id ? 'm' + e.member_id : 'g' + e.id)).size,
    remaining: active.length, seated: active.length - waiting, waiting, chips, avg: active.length ? Math.round(chips / active.length) : 0,
    contributions, fees, pool: pool.pool, overlay: pool.overlay, service: pool.service, leaderboard: pool.leaderboard, net: pool.net, paidOut, payouts, bountyIn, bountyPaid,
    at, regBlock: s.t.status === 'setup' ? C.regBlock(s.cfg, s.t.day, at, nowMs) : '',
    regOpen: s.t.status !== 'finished' && C.regOpen(s.cfg.levels, s.cfg, at) && !(s.t.status === 'setup' && C.regBlock(s.cfg, s.t.day, at, nowMs)),
  };
}

// The prize for a finished place (players busting in the same hand share their places).
export function prizeOf(entry, entries, rows) {
  if (!entry.place) return 0;
  const amounts = rows.map((r) => r.amount);
  if (!entry.place_to || entry.place_to === entry.place) return Number(amounts[entry.place - 1]) || 0;
  const group = entries.filter((e) => e.status !== 'void' && e.place === entry.place && e.place_to === entry.place_to).sort((a, b) => a.id - b.id);
  return C.tieShares(amounts, entry.place, entry.place_to)[Math.max(0, group.findIndex((e) => e.id === entry.id))] || 0;
}
const noteOf = (entry, rows) => (entry.place && rows[entry.place - 1] && rows[entry.place - 1].note) || '';

/* ---------------- writes ---------------- */
// Every change runs against the version it read; a second staff member's change in between makes it read again and retry.
async function mutate(env, id, now, user, fn) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const s = await load(env, id);
    const out = await fn(s);
    const stmts = [
      env.DB.prepare("SELECT CASE WHEN (SELECT version FROM tourneys WHERE id=?)=? THEN 1 ELSE json('conflict') END").bind(id, s.t.version),
      env.DB.prepare('UPDATE tourneys SET version=version+1,updated_at=? WHERE id=?').bind(now, id),
      ...(out.stmts || []),
    ];
    try { await env.DB.batch(stmts); } catch (e) {
      if (/malformed|conflict/i.test(String(e && e.message)) || isSerialClash(e)) continue;
      throw e;
    }
    return out.result || { ok: true };
  }
  throw err('Too many people are changing this tournament at once. Try again.', 409);
}
const event = (env, id, now, user, kind, detail) => env.DB.prepare('INSERT INTO tourney_events(tourney_id,at,actor,kind,detail) VALUES(?,?,?,?,?)').bind(id, now, str(user || 'staff', 60), kind, str(detail, 400));

// Waiting list: players who bought in while every seat was taken, in the order they paid.
// Each free seat goes to the first one in the line (a random free seat at the table with the fewest players).
const waitingOf = (entries) => entries.filter((e) => e.status === 'waiting').sort((a, b) => a.id - b.id);
function seatWaiting(env, id, now, user, tables, seated, entries) {
  const stmts = [], players = seated.map((e) => ({ id: e.id, table: e.tbl, seat: e.seat }));
  for (const w of waitingOf(entries)) {
    const seat = C.assignSeat(tables, players, rand);
    if (!seat) break;
    players.push({ id: w.id, table: seat.table, seat: seat.seat });
    stmts.push(env.DB.prepare("UPDATE tourney_entries SET status='active',tbl=?,seat=? WHERE id=? AND status='waiting'").bind(seat.table, seat.seat, w.id));
    stmts.push(event(env, id, now, user, 'seat', `${w.nick || w.name}${w.member_no ? ' #' + w.member_no : ''} · from the waiting list → ${seat.table} seat ${seat.seat}`));
  }
  return stmts;
}

// A cage ledger entry (the cage page reads these like its own records).
// A test tournament (practice) writes nothing to the cage books: cid '' and no statements.
function cageStmts(env, now, user, test, data) {
  if (test) return { cid: '', stmts: [] };
  const cid = 'tn' + Array.from(crypto.getRandomValues(new Uint8Array(10)), (b) => 'abcdefghijklmnopqrstuvwxyz0123456789'[b % 36]).join('');
  const doc = { date: cageDay(now), time: manilaTime(now), createdAt: new Date(now * 1000).toISOString(), voided: false, player: null, note: '', by: str(user || '', 60), ...data };
  return { cid, stmts: [
    env.DB.prepare('UPDATE cage_meta SET rev=rev+1 WHERE id=1'),
    env.DB.prepare("INSERT INTO cage_docs(coll,id,data,deleted,version,rev,updated,updated_by) VALUES('entries',?,?,0,1,(SELECT rev FROM cage_meta WHERE id=1),?,?)").bind(cid, JSON.stringify(doc), now, str(user || '', 60)),
  ] };
}
function cageVoidStmts(env, now, user, cid, reason) {
  if (!cid) return [];
  if (String(cid).includes(',')) return String(cid).split(',').filter(Boolean).flatMap((x) => cageVoidStmts(env, now, user, x, reason));
  return [
    env.DB.prepare('UPDATE cage_meta SET rev=rev+1 WHERE id=1'),
    env.DB.prepare("UPDATE cage_docs SET data=json_set(data,'$.voided',json('true'),'$.voidReason',?,'$.voidedAt',?,'$.voidedBy',?),version=version+1,rev=(SELECT rev FROM cage_meta WHERE id=1),updated=?,updated_by=? WHERE coll='entries' AND id=?")
      .bind(str(reason, 200), new Date(now * 1000).toISOString(), str(user || '', 60), now, str(user || '', 60), cid),
  ];
}
// Cash now in the cage's tournament cash pouch (every live cage entry's 'tour' legs; the close moves it into the cash float).
async function tourCash(env) {
  const r = await env.DB.prepare("SELECT COALESCE(SUM(json_extract(l.value,'$.v')),0) AS v FROM cage_docs d, json_each(d.data,'$.legs') l WHERE d.coll='entries' AND d.deleted=0 AND COALESCE(json_extract(d.data,'$.voided'),0)=0 AND json_extract(l.value,'$.a')='tour' AND COALESCE(json_extract(l.value,'$.m'),'cash')='cash'").first();
  return Math.round(Number((r && r.v) || 0) * 100) / 100;
}
// A cash prize / bounty is paid from the buy-in money in the tournament cash first. When that is not enough, the rest comes
// from the cash float: an Operation out · Tournament overlay entry moves it into the tournament cash (no P&L here; the
// overlay cost is booked when the tournament finishes).
async function overlayFor(env, now, user, test, id, tname, amount, method, who) {
  if (test || method !== 'cash' || !amount) return { cid: '', stmts: [], short: 0 };
  const have = await tourCash(env), short = Math.round((amount - have) * 100) / 100;
  if (short <= 0.004) return { cid: '', stmts: [], short: 0 };
  const c = cageStmts(env, now, user, test, { type: 'op_out', cat: 'Tournament overlay', method: 'cash', medium: 'cash', amount: short, approver: str(user || '', 60), auto: true,
    legs: [{ a: 'cf', m: 'cash', v: -short }, { a: 'tour', m: 'cash', v: short }], pl: null, tourney: id,
    summary: `Cash out · Tournament overlay ${C.peso(short)} · cash float → tournament cash (tournament cash had ${C.peso(Math.max(0, have))}; paying ${who} ${C.peso(amount)}) · Tournament ${tname}` });
  return { ...c, short };
}
// Money in: cash goes to the tournament cash pouch (kept apart from on-day cash, counted on its own at the close), chips to the chip float; the fee is income; a comp ticket costs the house its prize money.
// Profit and loss = what was paid minus what goes into the prize pool: the fee normally, 0 with the fee waived,
// a cost when a special price or a ticket is below the prize pool part.
const GOV_KEEP = 0.7, FEE_CAT = 'Tournament fees (70%)';
function moneyIn(method, paid, contrib, bounty = 0) {
  const v = paid - contrib - bounty;
  // P&L: the registration fee counts at 70% (PAGCOR 25% and CDC 5% come off it); a special price below the prize pool part is a
  // discount (a cost); a ticket's value is already a cost in Rewards, so it books nothing here.
  const pl = method === 'ticket' || !v ? null : v > 0 ? { cat: FEE_CAT, v: Math.round(v * GOV_KEEP * 100) / 100 } : { cat: 'Tournament discounts', v };
  // Cash: the prize pool (and bounty) part goes into the tournament cash; the fee is operation money and goes to the cash float.
  if (method === 'cash') { const fee = Math.max(0, v), pool = paid - fee; return { medium: 'cash', legs: [...(pool ? [{ a: 'tour', m: 'cash', v: pool }] : []), ...(fee ? [{ a: 'cf', m: 'cash', v: fee }] : [])], pl }; }
  if (method === 'chips') return { medium: 'chips', legs: paid ? [{ a: 'chip', m: 'chips', v: paid }] : [], pl };
  return { medium: null, legs: [], pl };
}
// Paid with a serial ticket: the prize pool (and bounty) part moves from the cash float into the tournament cash, so prizes
// are paid from the tournament cash as usual. A free ticket's cost is already in Rewards and a prize ticket came out of a
// prize pool, so neither books anything here; a presale ticket's fee part is registration fee income (70% kept).
// tks / shares: each ticket and the fee + pool part it pays; restMethod / restShare: the second half of a Double paid in
// cash (pool part → tournament cash, fee → cash float) or chips (chip float).
function ticketMoney(tks, shares, restMethod, restShare) {
  const pool = tks.reduce((a, t, i) => a + shares[i].pool, 0);
  const legs = pool ? [{ a: 'cf', m: 'cash', v: -pool }, { a: 'tour', m: 'cash', v: pool }] : [];
  if (restMethod === 'cash') { if (restShare.pool) legs.push({ a: 'tour', m: 'cash', v: restShare.pool }); if (restShare.fee) legs.push({ a: 'cf', m: 'cash', v: restShare.fee }); }
  if (restMethod === 'chips' && restShare.pool + restShare.fee) legs.push({ a: 'chip', m: 'chips', v: restShare.pool + restShare.fee });
  const fee = tks.reduce((a, t, i) => a + (t.reason === 'presale' ? shares[i].fee : 0), 0) + (restMethod ? restShare.fee : 0);
  return { medium: 'cash', legs, pl: fee ? { cat: FEE_CAT, v: Math.round(fee * GOV_KEEP * 100) / 100 } : null };
}
// Supervisors who may approve (the cage's own list, Cage → Settings).
const DEFAULT_APPROVERS = ['Joy', 'Geraldine', 'Cey', 'Phoebe', 'Wilmer'];
async function approversOf(env) {
  try {
    const r = await env.DB.prepare("SELECT data FROM cage_docs WHERE coll='config' AND id='settings' AND deleted=0").first();
    const l = r && JSON.parse(r.data).supervisors;
    if (Array.isArray(l) && l.length) return l.map(String);
  } catch { /* no cage settings yet */ }
  return DEFAULT_APPROVERS;
}
const okApprover = (list, name) => list.find((x) => x.toLowerCase() === String(name || '').trim().toLowerCase()) || '';

/* ---------------- members ---------------- */
async function memberOf(env, no) {
  const m = await env.DB.prepare('SELECT * FROM members WHERE member_no=? COLLATE NOCASE').bind(normNo(no)).first();
  if (!m) throw err('Member ' + no + ' not found.', 404);
  if (m.status !== 'active') throw err(`${displayName(m)} is ${m.status} and cannot play.`, 403);
  return m;
}
const publicNick = (e) => e.nick || String(e.name || '').split(' ')[0] || 'Player';

/* ---------------- actions ---------------- */
async function register(env, id, now, user, b) {
  const action = ['buyin', 'rebuy', 'addon'].includes(b.action) ? b.action : null;
  if (!action) throw err('Choose Buy-in, Rebuy or Add-on.');
  const member = b.member_no ? await memberOf(env, b.member_no) : null;
  const guest = !member && !b.entry_id ? str(b.guest_name, 60) : '';
  if (!member && !guest && !b.entry_id) throw err('Tap the member card or type the member number.');
  // A tapped member card is checked and kept on the record (typed member numbers stay possible).
  const cardUid = String(b.card_uid || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (cardUid) {
    const card = await env.DB.prepare('SELECT member_id,active FROM member_cards WHERE uid=?').bind(cardUid).first();
    if (!card || !card.active || !member || card.member_id !== member.id) throw err('The tapped card does not belong to this member.', 403);
  }
  // Late entry: a supervisor lets a buy-in / add-on through after registration or the add-on break closed
  // (a player who was already sitting in but was not entered in time). Logged and audited.
  const lateBy = b.late_approved_by ? okApprover(await approversOf(env), b.late_approved_by) : '';
  if (b.late_approved_by && !lateBy) throw err('Choose the supervisor who approved the late entry.', 403);
  // 'dress': the tournament's own Re-Entry discount (e.g. Christmas red + green 50%), set in the tournament settings.
  // Cage staff press it, no supervisor: the discount comes off the prize pool part, so it costs the house nothing.
  const promo = ['feewaived', 'special', 'dress'].includes(b.promo) ? b.promo : '';
  // Paid with a ticket: the serial number written on it (every ticket is tracked; see tickets.mjs).
  const tSerial = b.method === 'ticket' ? normSerial(b.ticket_serial) : '';
  if (b.method === 'ticket' && !tSerial) throw err('Type the serial number written on the ticket (like 26-12-001-A).');
  // A Double paid with a ticket: the second half with a second ticket, or in cash / chips.
  const tSerial2 = b.method === 'ticket' && b.ticket_serial2 ? normSerial(b.ticket_serial2) : '';
  if (b.method === 'ticket' && b.ticket_serial2 && !tSerial2) throw err('The second ticket serial is not complete (like 26-12-002-C).');
  const restMethod0 = b.rest_method === 'chips' ? 'chips' : 'cash';
  const reason = str(b.reason, 120), approvedBy = promo && promo !== 'dress' ? okApprover(await approversOf(env), b.approved_by) : '';
  if (promo && promo !== 'dress') {
    if (!approvedBy) throw err('Choose the supervisor who approved it.');
    if (!reason) throw err('Write the reason (e.g. birthday promo, VIP, staff event).');
  }
  return mutate(env, id, now, user, async (s) => {
    if (['finished', 'cancelled'].includes(s.t.status)) throw err('This tournament is ' + s.t.status + '.');
    const sum = summarize(s, now * 1000), cfg = s.cfg;
    const mine = member ? s.entries.filter((e) => e.member_id === member.id && e.status !== 'void') : b.entry_id ? s.entries.filter((e) => e.id === Number(b.entry_id) && e.status !== 'void') : [];
    const activeE = mine.find((e) => e.status === 'active');
    const waitE = mine.find((e) => e.status === 'waiting');
    const queue = waitingOf(s.entries);
    const who = member ? `${member.nickname || displayName(member)} #${member.member_no}` : guest || (mine[0] && mine[0].name) || 'Guest';
    // Double Re-Buy / Double Add-on: twice the amount and chips, the registration fee once.
    const double = !!b.double;
    // Buy-in / Re-Entry + Add-on (or Double Add-on) in one press during the add-on break (owner, 23 Dec 2026): the player sits down
    // with all the chips. Two money records and two cage records, saved together or not at all.
    const combo = action !== 'addon' && ['single', 'double'].includes(b.with_addon) ? b.with_addon : '';
    if (b.with_addon && !combo) throw err(`An Add-on in the same step goes with a Buy-in or a ${cfg.rebuy.label}.`);
    if (combo) {
      const shut = C.addonClosed(cfg, sum.at);
      if (shut) throw err(shut, 409);
      if (combo === 'double' && !cfg.addon.double) throw err('Double Add-on is not on for this tournament.');
      if (b.promo === 'special') throw err(`Special price is for one item: record the ${action === 'buyin' ? 'Buy-in' : cfg.rebuy.label} first, then the Add-on.`);
      if (b.record_only) throw err('Record the late entries one by one.');
    }
    if (double && !((action === 'rebuy' && cfg.rebuy.double) || (action === 'addon' && cfg.addon.double))) throw err(`Double ${action === 'addon' ? 'Add-on' : cfg.rebuy.label} is not on for this tournament.`);
    const base0 = action === 'buyin' ? cfg.buyin : action === 'rebuy' ? cfg.rebuy : cfg.addon;
    let part = double ? { ...base0, contrib: base0.doubleContrib ?? base0.contrib * 2, fee: base0.doubleFee ?? base0.fee, stack: base0.stack * 2 } : base0;
    const bountyPart = action === 'addon' ? 0 : cfg.bounty.amount;
    const amount = part.contrib + part.fee + bountyPart; // list price
    let method = METHODS.includes(b.method) ? b.method : 'cash';
    if (!amount) method = 'free';
    if (amount && method === 'free') throw err('This costs ' + C.peso(amount) + ': choose cash, chips or ticket.');
    if (promo && method === 'ticket') throw err('A ticket already pays everything: no fee waiver or special price with it.');
    if (promo && !amount) throw err('This is free already.');
    // Tickets (owner, 19 Dec 2026): one ticket pays ONE Buy-in / Re-Entry / Add-on and at most its price (a ₱1,200 ticket
    // on a ₱1,000 Re-Entry counts as ₱1,000; the rest is not given back). A Double is two: the ticket pays the first half,
    // the second half is a second ticket or cash / chips. Each ticket must be good here and worth at least its half.
    // covers[i] = price paid by tickets[i]; rest = cash / chips for the second half.
    const tks = [], covers = [];
    let rest = 0, restMethod = null;
    if (method === 'ticket') {
      const unit = double ? base0.contrib + base0.fee + bountyPart : amount;
      const check = async (ser, price) => {
        const t = await ticketBySerial(env, ser);
        const why = useProblem(t && { ...t, used_where: t.used_tourney ? `${t.used_tourney}, ${t.used_kind}` : t.used_kind }, { price, tname: s.t.name, day: cageDay(now), tid: id });
        if (why) throw err(why, 409);
        return t;
      };
      tks.push(await check(tSerial, unit)); covers.push(unit);
      if (double) {
        if (tSerial2) { if (tSerial2 === tSerial) throw err('The same ticket cannot pay both halves.'); tks.push(await check(tSerial2, amount - unit)); covers.push(amount - unit); }
        else { rest = amount - unit; restMethod = restMethod0; }
      } else if (tSerial2) throw err('A second ticket is only for a Double.');
    }
    const tk = tks[0] || null;
    const presale = !!tk && tk.reason === 'presale';
    // Fee first (on the first payment), then the prize pool: what each payment adds to the fee and to the pool.
    const shares = [...covers, ...(rest ? [rest] : [])].reduce((acc, c) => { const f = Math.min(c, Math.max(0, part.fee - acc.fee)); acc.list.push({ fee: f, pool: c - f }); acc.fee += f; return acc; }, { fee: 0, list: [] }).list;
    const restShare = rest ? shares[shares.length - 1] : { fee: 0, pool: 0 };
    const ticketFeeIncome = tks.reduce((a, t, i) => a + (t.reason === 'presale' ? shares[i].fee : 0), 0);
    // paid = money actually taken; fee = the fee part of it; discount = list price − paid; a ticket is worth the list price.
    let paid = method === 'ticket' ? rest : method === 'free' ? 0 : amount;
    if (promo === 'dress') {
      const pct = cfg.rebuy.promoPct || 0;
      if (action !== 'rebuy' || !pct) throw err(`No ${cfg.rebuy.label} discount is set for this tournament.`);
      part = { ...part, contrib: Math.round(part.contrib * (100 - pct) / 100) };
      paid = part.contrib + part.fee + bountyPart;
    }
    if (promo === 'feewaived') { if (!part.fee) throw err('There is no fee to waive.'); paid = part.contrib + bountyPart; }
    if (promo === 'special') {
      paid = Math.floor(Number(b.price));
      if (!(paid >= 0 && paid < amount)) throw err(`Type the special price (less than ${C.peso(amount)}).`);
    }
    // A presale ticket was paid for, so its fee part is a real registration fee (PAGCOR / CDC apply); a free ticket has none.
    const fee = method === 'ticket' ? ticketFeeIncome + restShare.fee : Math.max(0, paid - part.contrib - bountyPart);
    const discount = method === 'ticket' || promo === 'dress' ? 0 : amount - paid; // dress: off the prize pool, not a house cost
    const ticketValue = method === 'ticket' ? covers.reduce((a, c) => a + c, 0) : 0;
    const stmts = [];
    let entryId = null, seat = null, newEntry = false, waitPos = 0, revive = null;

    let late = false;
    if (action === 'buyin') {
      if ((sum.regBlock || !sum.regOpen) && lateBy && sum.at.started) {
        // The player was already sitting in, so everyone who went out after registration closed finished one place lower.
        if (s.entries.some((e) => e.place === 1)) throw err('The tournament has a winner already.');
        if (s.entries.some((e) => e.place && e.paid_at)) throw err('A prize has been paid already: a late entry would change the places.');
        late = true;
        if (s.entries.some((e) => e.place)) stmts.push(env.DB.prepare('UPDATE tourney_entries SET place=place+1, place_to=CASE WHEN place_to IS NULL THEN NULL ELSE place_to+1 END WHERE tourney_id=? AND place IS NOT NULL').bind(id));
      } else {
        if (sum.regBlock) throw err(sum.regBlock);
        if (!sum.regOpen) throw err('Registration is closed.');
      }
      if (waitE) throw err(`${who} is already on the waiting list (#${queue.indexOf(waitE) + 1}).`, 409);
      if (mine.length) throw err(`${who} already has an entry${activeE ? ` (${activeE.tbl} seat ${activeE.seat})` : ''}. Use ${cfg.rebuy.label}.`, 409);
      newEntry = true;
    } else if (action === 'rebuy') {
      if (!cfg.rebuy.enabled) throw err(cfg.rebuy.label + ' is off for this tournament.');
      // Late (supervisor): a re-buy written on the paper sheet but not entered in time; recorded on the player's seat.
      if ((sum.regBlock || !sum.regOpen) && lateBy && sum.at.started) late = true;
      else {
        if (sum.regBlock) throw err(sum.regBlock);
        if (!sum.regOpen) throw err('Registration is closed: no more ' + cfg.rebuy.label.toLowerCase() + 's.');
      }
      if (!mine.length) throw err(`${who} has no buy-in yet. Use Buy-in.`);
      if (waitE) throw err(`${who} is on the waiting list (#${queue.indexOf(waitE) + 1}) and has not played yet.`, 409);
      const used = s.tx.filter((x) => !x.voided && x.kind === 'rebuy' && mine.some((e) => e.id === x.entry_id)).length;
      if (cfg.rebuy.max && used >= cfg.rebuy.max) throw err(`${who} already used ${used} of ${cfg.rebuy.max} ${cfg.rebuy.label.toLowerCase()}s.`);
      if (activeE) {
        if (!cfg.rebuy.whileActive && !late) throw err(`${who} is still playing (${activeE.tbl} seat ${activeE.seat}). ${cfg.rebuy.label} is only after busting.`, 409);
        entryId = activeE.id;
      } else if (late && b.record_only) {
        // Late (supervisor) catch-up for a player already out: the re-buy goes on their last entry, which stays out.
        const last = mine.filter((e) => e.status === 'busted').sort((a, b2) => b2.id - a.id)[0];
        if (!last) throw err(`${who} is not out.`);
        entryId = last.id;
      } else if (cfg.rebuy.mode === 'rebuy') {
        // Re-Buy: the busted entry comes back (no new entry): same seat if it is still free.
        revive = mine.filter((e) => e.status === 'busted').sort((a, b2) => b2.id - a.id)[0];
        if (!revive) throw err(`${who} is not out.`);
        if (revive.place) throw err(`${who} already finished ${C.ordinal(revive.place)}: registration was closed.`);
        entryId = revive.id;
      } else newEntry = true;
    } else {
      const shut = C.addonClosed(cfg, sum.at);
      if (shut && lateBy && cfg.addon.enabled && sum.at.started && sum.at.idx >= C.addonBreak(cfg)) late = true;
      else if (shut) throw err(shut, 409);
      // Late (supervisor), for a player already out: the add-on they bought at the break goes on their last entry
      // (it was in play, so the chip count and the paper sheet stay right). Places do not change.
      const target = activeE || (late && mine.filter((e) => e.status === 'busted').sort((a, b2) => b2.id - a.id)[0]);
      if (!target) throw err(waitE ? `${who} is on the waiting list: add-on after they are seated.` : `${who} is not playing right now.`);
      const used = s.tx.filter((x) => !x.voided && x.kind === 'addon' && x.entry_id === target.id).length;
      if (used >= cfg.addon.max) throw err(`${who} already took ${used} add-on${used > 1 ? 's' : ''}.`);
      entryId = target.id;
    }

    if (combo) {
      if (late) throw err('Record the late entries one by one.');
      const used = newEntry ? 0 : s.tx.filter((x) => !x.voided && x.kind === 'addon' && x.entry_id === entryId).length;
      if (used >= cfg.addon.max) throw err(`${who} already took ${used} add-on${used > 1 ? 's' : ''}: use ${cfg.rebuy.label} only.`);
    }

    if (revive) {
      const players = s.entries.filter((e) => e.status === 'active').map((e) => ({ id: e.id, table: e.tbl, seat: e.seat }));
      const free = cfg.tables.some((t) => t.name === revive.tbl && t.open) && !players.some((p) => p.table === revive.tbl && p.seat === revive.seat);
      seat = free ? { table: revive.tbl, seat: revive.seat } : queue.length ? null : C.assignSeat(cfg.tables, players, rand);
      if (!seat) waitPos = queue.length + 1;
      stmts.push(env.DB.prepare("UPDATE tourney_entries SET status=?,tbl=?,seat=?,busted_at=NULL,busted_level='' WHERE id=? AND status='busted'").bind(seat ? 'active' : 'waiting', seat ? seat.table : '', seat ? seat.seat : 0, revive.id));
    }
    if (newEntry) {
      const players = s.entries.filter((e) => e.status === 'active').map((e) => ({ id: e.id, table: e.tbl, seat: e.seat }));
      const last = mine.slice().sort((a, b2) => b2.id - a.id)[0];
      // Somebody already waiting keeps their place in line: a new player goes to the back of it.
      if (queue.length) seat = null;
      else if (action === 'rebuy' && cfg.rebuy.sameSeat && last && cfg.tables.some((t) => t.name === last.tbl && t.open) && !players.some((p) => p.table === last.tbl && p.seat === last.seat)) seat = { table: last.tbl, seat: last.seat };
      else seat = C.assignSeat(cfg.tables, players, rand);
      if (!seat) waitPos = queue.length + 1;
      const base = member || {};
      stmts.push(env.DB.prepare('INSERT INTO tourney_entries(tourney_id,member_id,member_no,name,nick,nationality,status,tbl,seat,created_at,created_by) VALUES(?,?,?,?,?,?,?,?,?,?,?)')
        .bind(id, member ? member.id : null, base.member_no || '', member ? displayName(member) : guest || (last && last.name) || 'Guest', member ? base.nickname || '' : (last && last.nick) || '', base.nationality || (last && last.nationality) || '', seat ? 'active' : 'waiting', seat ? seat.table : '', seat ? seat.seat : 0, now, str(user || '', 60)));
    }
    const label = (double ? 'Double ' : '') + (action === 'rebuy' ? cfg.rebuy.label : KIND_LABEL[action]);
    const cage = amount ? (tk ? ticketMoney(tks, shares, restMethod, restShare) : moneyIn(method, paid, part.contrib, bountyPart)) : null;
    const tkText = tks.length ? ` · paid with ticket${tks.length > 1 ? 's' : ''} ${tks.map((t, i) => `${t.serial} (${TICKET_REASONS[t.reason] || t.reason}, worth ${C.peso(t.value)}, counts ${C.peso(covers[i])})`).join(' + ')}${rest ? ` + ${C.peso(rest)} ${restMethod}` : ''} · ${C.peso(shares.slice(0, tks.length).reduce((a, x) => a + x.pool, 0))} cash float → tournament cash` : '';
    const lateTxt = late ? ` · LATE (approved by ${lateBy})` : '';
    const special = lateTxt + (promo === 'feewaived' ? ` · FEE WAIVED (${reason}, approved by ${approvedBy})` : promo === 'special' ? ` · SPECIAL PRICE ${C.peso(paid)} instead of ${C.peso(amount)} (${reason}, approved by ${approvedBy})` : promo === 'dress' ? ` · ${(cfg.rebuy.promoLabel || 'DISCOUNT').toUpperCase()} −${cfg.rebuy.promoPct}% ${C.peso(paid)} instead of ${C.peso(amount)} (prize pool gets ${C.peso(part.contrib)})` : '');
    const c = cage && (cage.legs.length || cage.pl) ? cageStmts(env, now, user, !!s.cfg.test, { type: 'tourney_in', method, medium: cage.medium, amount: tk ? part.contrib + bountyPart : paid, legs: cage.legs, pl: cage.pl, tourney: id,
      summary: `Tournament ${s.t.name} · ${label} · ${who} · ${C.peso(paid)} (prize pool ${C.peso(part.contrib)}${bountyPart ? ', bounty ' + C.peso(bountyPart) : ''}${fee ? ', fee ' + C.peso(fee) : ''})${tk ? tkText : method === 'chips' ? ' · paid in chips' : ''}${special}` }) : null;
    const cid = c ? c.cid : '';
    // The money record right after the new entry (it takes the entry's id), the cage record after that.
    const uses = s.cfg.test ? [] : tks.map((t) => useStmts(env, now, user, t, { tourneyId: id, memberId: member ? member.id : (mine[0] && mine[0].member_id) || null, kind: `${label} · ${s.t.name} (${s.t.day})` }));
    for (const u of uses) stmts.push(u.guard);
    stmts.push(env.DB.prepare(`INSERT INTO tourney_tx(tourney_id,entry_id,member_id,kind,method,amount,contrib,fee,chips,at,actor,cage_id,list_price,discount,ticket_value,promo,note,approved_by,bounty,card_uid) VALUES(?,${newEntry ? 'last_insert_rowid()' : '?'},?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .bind(...[id, ...(newEntry ? [] : [entryId]), member ? member.id : (mine[0] && mine[0].member_id) || null, action, method, paid, part.contrib, fee, part.stack, now, str(user || '', 60), cid, amount, discount, ticketValue, promo, [double ? 'Double' : '', promo === 'dress' ? `${cfg.rebuy.promoLabel || 'Discount'} −${cfg.rebuy.promoPct}%` : promo ? reason : '', tks.length ? tks.map((t) => `Ticket ${t.serial}${t.reason === 'presale' ? ' (presale)' : ''}`).join(' + ') + (rest ? ` + ${restMethod} ${C.peso(rest)}` : '') : ''].filter(Boolean).join(' · '), promo ? approvedBy : '', bountyPart, cardUid]));
    for (const u of uses) stmts.push(u.update); // all right after the money record (they take its id)
    for (const u of uses) stmts.push(...u.after);
    if (c) stmts.push(...c.stmts);
    // A presale ticket worth more than what it paid here: the rest was paid for and is not given back, so the house keeps it.
    tks.forEach((t, i) => { const unusedValue = t.reason === 'presale' ? t.value - covers[i] : 0;
      if (unusedValue > 0) { const k = cageStmts(env, now, user, !!s.cfg.test, { type: 'tourney_adj', method: null, medium: null, amount: unusedValue, legs: [], pl: { cat: 'Tournament tickets not fully used (kept)', v: unusedValue }, tourney: id,
        summary: `Tournament ${s.t.name} · ${label} · ${who} · presale ticket ${t.serial} worth ${C.peso(t.value)} used for ${C.peso(covers[i])}: the other ${C.peso(unusedValue)} is kept` }); stmts.push(...k.stmts); } });
    // The add-on part of a combo: its own money record and cage record (a ticket pays the Buy-in / Re-Entry; the add-on is cash / chips).
    let extra = null;
    if (combo) {
      const A = cfg.addon, dbl = combo === 'double', aLabel = (dbl ? 'Double ' : '') + KIND_LABEL.addon;
      const contrib = dbl ? A.doubleContrib ?? A.contrib * 2 : A.contrib, aFee = dbl ? A.doubleFee ?? A.fee : A.fee, stack = A.stack * (dbl ? 2 : 1), aAmount = contrib + aFee;
      const aMethod = !aAmount ? 'free' : ['cash', 'chips'].includes(b.method) ? b.method : restMethod0;
      const aCage = aAmount ? moneyIn(aMethod, aAmount, contrib) : null;
      const ac = aCage && (aCage.legs.length || aCage.pl) ? cageStmts(env, now, user, !!s.cfg.test, { type: 'tourney_in', method: aMethod, medium: aCage.medium, amount: aAmount, legs: aCage.legs, pl: aCage.pl, tourney: id,
        summary: `Tournament ${s.t.name} · ${aLabel} · ${who} · ${C.peso(aAmount)} (prize pool ${C.peso(contrib)}${aFee ? ', fee ' + C.peso(aFee) : ''})${aMethod === 'chips' ? ' · paid in chips' : ''} · together with ${label}` }) : null;
      // The new entry is the newest one of this tournament (the version check keeps anyone else out of this batch).
      stmts.push(env.DB.prepare(`INSERT INTO tourney_tx(tourney_id,entry_id,member_id,kind,method,amount,contrib,fee,chips,at,actor,cage_id,list_price,discount,ticket_value,promo,note,approved_by,bounty,card_uid) VALUES(?,${newEntry ? '(SELECT MAX(id) FROM tourney_entries WHERE tourney_id=?)' : '?'},?,'addon',?,?,?,?,?,?,?,?,?,0,0,'',?,'',0,?)`)
        .bind(id, newEntry ? id : entryId, member ? member.id : (mine[0] && mine[0].member_id) || null, aMethod, aAmount, contrib, aFee, stack, now, str(user || '', 60), ac ? ac.cid : '', aAmount, dbl ? 'Double' : '', cardUid));
      if (ac) stmts.push(...ac.stmts);
      stmts.push(event(env, id, now, user, 'addon', `${who} · ${aLabel} (with ${label})`));
      extra = { label: aLabel, amount: aAmount, pool: contrib, fee: aFee, method: aMethod, chips: stack, total_chips: part.stack + stack };
    }
    if ((newEntry || revive) && seat) stmts.push(event(env, id, now, user, 'seat', `${who} · ${label} → ${seat.table} seat ${seat.seat}${special}`));
    else if (newEntry || revive) stmts.push(event(env, id, now, user, 'wait', `${who} · ${label} → waiting list #${waitPos} (all seats taken)${special}`));
    else stmts.push(event(env, id, now, user, action, `${who} · ${label}${special}`));
    if (late) stmts.push(auditStmt(env, now, user || 'staff', 'tournament.late', `${s.t.name}: ${who} ${label} after the deadline · approved by ${lateBy}`, member ? member.id : null));
    if (promo) stmts.push(auditStmt(env, now, user || 'staff', 'tournament.promo', `${s.t.name}: ${who} ${label}${special}`, member ? member.id : null));
    if (s.t.status === 'setup' && sum.at.started) stmts.push(env.DB.prepare("UPDATE tourneys SET status='running' WHERE id=?").bind(id));
    return { stmts, result: { ok: true, action, label, who, amount: paid, list_price: amount, promo, method, ticket: tk ? { serial: tk.serial, value: tk.value, reason: tk.reason } : null, tickets: tks.map((t, i) => ({ serial: t.serial, value: t.value, counts: covers[i] })), rest, rest_method: restMethod, addon: extra, seat, waiting: waitPos, entry_id: entryId, cash_split: method === 'cash' && cage || extra && extra.method === 'cash' ? { pool: (method === 'cash' && cage && (cage.legs.find((l) => l.a === 'tour') || {}).v || 0) + (extra && extra.method === 'cash' ? extra.pool : 0), fee: (method === 'cash' && cage && (cage.legs.find((l) => l.a === 'cf') || {}).v || 0) + (extra && extra.method === 'cash' ? extra.fee : 0) } : null } };
  });
}

async function voidTx(env, id, now, user, b) {
  const txId = Number(b.tx_id), reason = str(b.reason, 200);
  if (!reason) throw err('Write why it is cancelled.');
  return mutate(env, id, now, user, async (s) => {
    const x = s.tx.find((t) => t.id === txId);
    if (!x) throw err('Record not found.', 404);
    if (x.voided) throw err('Already cancelled.');
    const e = s.entries.find((en) => en.id === x.entry_id);
    const stmts = [env.DB.prepare('UPDATE tourney_tx SET voided=1,void_reason=? WHERE id=?').bind(reason, txId), ...cageVoidStmts(env, now, user, x.cage_id, 'Tournament record cancelled: ' + reason)];
    const firstTx = e && s.tx.filter((t) => t.entry_id === e.id && !t.voided && t.kind !== 'payout').sort((a, b2) => a.id - b2.id)[0];
    if (x.method === 'ticket') stmts.push(...unuseStmts(env, x.id)); // the ticket can be used again
    if (x.kind === 'payout') {
      // A ticket given with this prize is cancelled with it (unless it was already used somewhere).
      const given = await all(env.DB.prepare("SELECT serial,status,expire_cage_id FROM tickets WHERE prize_tx_id=?").bind(x.id));
      const gone = given.find((t) => t.status === 'used');
      if (gone) throw err(`The prize ticket ${gone.serial} was already used. This payment cannot be cancelled.`, 409);
      for (const t of given.filter((t) => t.status === 'issued' || t.status === 'expired')) {
        stmts.push(env.DB.prepare("UPDATE tickets SET status='void',voided_at=?,voided_by=?,void_reason=? WHERE serial=?").bind(now, str(user || '', 60), 'Prize payment cancelled: ' + reason, t.serial));
        if (t.expire_cage_id) stmts.push(...cageVoidStmts(env, now, user, t.expire_cage_id, 'Prize payment cancelled: ' + reason));
      }
      stmts.push(env.DB.prepare('UPDATE tourney_entries SET prize=0,paid_at=NULL,paid_by=? WHERE id=?').bind('', x.entry_id));
    }
    else if (x.kind === 'bounty') stmts.push(env.DB.prepare('UPDATE tourney_entries SET bounty_paid_at=NULL,bounty_tx=NULL WHERE bounty_tx=?').bind(x.id));
    else if (e && firstTx && firstTx.id === x.id) {
      // Cancelling the money that created a seat removes that entry (only while nothing else is on it).
      if (s.tx.some((t) => t.entry_id === e.id && !t.voided && t.id !== x.id)) throw err('Cancel the later rebuy / add-on / prize on this entry first.');
      if (e.status !== 'active' && e.status !== 'waiting') throw err('This player is already out. Undo the elimination first, then cancel.');
      stmts.push(env.DB.prepare("UPDATE tourney_entries SET status='void' WHERE id=?").bind(e.id));
      if (e.status === 'active') stmts.push(...seatWaiting(env, id, now, user, s.cfg.tables, s.entries.filter((x) => x.status === 'active' && x.id !== e.id), s.entries));
    }
    stmts.push(event(env, id, now, user, 'void', `${KIND_LABEL[x.kind] || x.kind} ${C.peso(x.amount)} cancelled${e ? ' · ' + (e.nick || e.name) : ''} · ${reason}`));
    stmts.push(auditStmt(env, now, user || 'staff', 'tournament.void', `${s.t.name}: ${KIND_LABEL[x.kind] || x.kind} ${C.peso(x.amount)} cancelled · ${reason}`, x.member_id));
    return { stmts };
  });
}

async function bust(env, id, now, user, b) {
  const ids = Array.isArray(b.entry_ids) ? b.entry_ids.map(Number).filter(Boolean) : [];
  if (!ids.length || ids.length > 10) throw err('Choose who is out.');
  return mutate(env, id, now, user, async (s) => {
    const sum = summarize(s, now * 1000);
    const active = s.entries.filter((e) => e.status === 'active');
    const waiting = waitingOf(s.entries);
    const out = ids.map((i) => active.find((e) => e.id === i));
    if (out.some((e) => !e)) throw err('One of these players is not playing any more. Reload.', 409);
    if (new Set(ids).size !== ids.length) throw err('A player is listed twice.');
    if (out.length >= active.length + waiting.length) throw err('At least one player must stay in.');
    const n = active.length + waiting.length, k = out.length, level = C.itemLabel(s.cfg.levels, sum.at.idx);
    const placed = !sum.regOpen; // during registration a busted player may still rebuy: no place yet
    const stmts = [];
    // Bounty: who knocked them out (must still be playing).
    const by = b.by ? active.find((e) => e.id === Number(b.by)) : null;
    if (b.by && (!by || ids.includes(by.id))) throw err('The player who knocked them out must still be playing.');
    const bty = s.cfg.bounty.amount;
    out.forEach((e, i) => {
      const place = !placed ? null : b.tie ? n - k + 1 : n - i;
      const to = !placed ? null : b.tie ? n : null;
      stmts.push(env.DB.prepare("UPDATE tourney_entries SET status='busted',place=?,place_to=?,busted_at=?,busted_level=?,elim_by=?,bounty=? WHERE id=? AND status='active'").bind(place, to, now, level, by ? by.id : null, by && bty ? bty : 0, e.id));
    });
    const names = out.map((e) => e.nick || e.name).join(', ');
    const byTxt = by ? ` · by ${by.nick || by.name}${bty ? ' (bounty ' + C.peso(bty * k) + ')' : ''}` : '';
    stmts.push(event(env, id, now, user, 'bust', (placed ? `${names} out · ${b.tie && k > 1 ? `${C.ordinal(n - k + 1)}–${C.ordinal(n)} (same hand)` : out.map((e, i) => C.ordinal(n - i)).join(', ')} · ${level}` : `${names} out · ${level} (registration open)`) + byTxt));
    // The freed seats go to the waiting list.
    stmts.push(...seatWaiting(env, id, now, user, s.cfg.tables, active.filter((e) => !ids.includes(e.id)), s.entries));
    if (placed && n - k === 1) {
      const win = active.find((e) => !ids.includes(e.id)) || waiting[0];
      stmts.push(env.DB.prepare('UPDATE tourney_entries SET place=1,place_to=NULL,elim_by=?,bounty=? WHERE id=?').bind(bty ? win.id : null, bty, win.id));
      stmts.push(event(env, id, now, user, 'win', `${win.nick || win.name} wins`));
    }
    return { stmts, result: { ok: true, remaining: n - k, placed } };
  });
}

async function unbust(env, id, now, user, b) {
  const eid = Number(b.entry_id);
  return mutate(env, id, now, user, async (s) => {
    const e = s.entries.find((x) => x.id === eid);
    if (!e || e.status !== 'busted') throw err('This player is not out.');
    if (e.paid_at) throw err('The prize was paid: cancel the payment first.');
    if (e.bounty_paid_at) throw err('The bounty for this player was paid: cancel that payment first.');
    if (e.member_id && s.entries.some((x) => x.member_id === e.member_id && x.id > e.id && x.status !== 'void')) throw err('This player already bought in again. Cancel that first.');
    if (s.entries.some((x) => x.status === 'active' && x.tbl === e.tbl && x.seat === e.seat)) throw err(`${e.tbl} seat ${e.seat} is taken now. Move that player first.`);
    const stmts = [env.DB.prepare("UPDATE tourney_entries SET status='active',place=NULL,place_to=NULL,busted_at=NULL,busted_level='',elim_by=NULL,bounty=0 WHERE id=?").bind(eid)];
    const winner = s.entries.find((x) => x.status === 'active' && x.place === 1);
    if (winner) {
      if (winner.bounty_paid_at) throw err('The winner\'s own bounty was paid: cancel that payment first.');
      stmts.push(env.DB.prepare('UPDATE tourney_entries SET place=NULL,elim_by=NULL,bounty=0 WHERE id=?').bind(winner.id));
    }
    stmts.push(event(env, id, now, user, 'undo', `${e.nick || e.name} back in (${e.tbl} seat ${e.seat})`));
    return { stmts };
  });
}

async function move(env, id, now, user, b) {
  const moves = Array.isArray(b.moves) ? b.moves.slice(0, 200) : [];
  if (!moves.length) throw err('Nothing to move.');
  return mutate(env, id, now, user, async (s) => {
    const active = s.entries.filter((e) => e.status === 'active');
    const where = new Map(active.map((e) => [e.id, { table: e.tbl, seat: e.seat }]));
    const lines = [];
    for (const m of moves) {
      const e = active.find((x) => x.id === Number(m.id));
      if (!e) throw err('A player in this move is not playing any more. Reload.', 409);
      const t = s.cfg.tables.find((x) => x.name === m.table);
      if (!t || !t.open) throw err(`Table ${m.table} is not open.`);
      const seat = Math.floor(Number(m.seat));
      if (!(seat >= 1 && seat <= t.seats)) throw err(`${m.table} has no seat ${m.seat}.`);
      where.set(e.id, { table: t.name, seat });
      lines.push(`${e.nick || e.name} ${e.tbl}#${e.seat} → ${t.name}#${seat}`);
    }
    const keys = [...where.values()].map((w) => w.table + '#' + w.seat);
    if (new Set(keys).size !== keys.length) throw err('Two players would sit in the same seat.', 409);
    const stmts = moves.map((m) => env.DB.prepare('UPDATE tourney_entries SET tbl=?,seat=? WHERE id=?').bind(where.get(Number(m.id)).table, where.get(Number(m.id)).seat, Number(m.id)));
    const why = ['balance', 'break', 'final', 'manual'].includes(b.why) ? b.why : 'manual';
    // A broken table closes; at the final table every other table closes (all are empty now).
    const after = [...where.values()];
    const close = why === 'break' ? [str(b.table, 12)] : why === 'final' ? s.cfg.tables.filter((t) => t.name !== str(b.table, 12)).map((t) => t.name) : [];
    const shut = close.filter((n) => n && !after.some((w) => w.table === n));
    if (shut.length) stmts.push(env.DB.prepare('UPDATE tourneys SET config=? WHERE id=?').bind(JSON.stringify({ ...s.cfg, tables: s.cfg.tables.map((t) => (shut.includes(t.name) ? { ...t, open: false } : t)) }), id));
    stmts.push(event(env, id, now, user, 'move', `${{ balance: 'Balance', break: 'Table break', final: 'Final table', manual: 'Moved' }[why]}${b.table ? ' ' + str(b.table, 12) : ''}: ${lines.join(' · ')}`));
    return { stmts };
  });
}

async function pay(env, id, now, user, b, role) {
  const eid = Number(b.entry_id);
  const uid = String(b.card_uid || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const card = uid ? await env.DB.prepare('SELECT member_id,active FROM member_cards WHERE uid=?').bind(uid).first() : null;
  const approvers = await approversOf(env);
  return mutate(env, id, now, user, async (s) => {
    const e = s.entries.find((x) => x.id === eid);
    if (!e || e.status === 'void') throw err('Entry not found.', 404);
    if (!e.place) throw err('This player has no finishing place yet.');
    if (e.paid_at) throw err('Already paid.');
    const sum = summarize(s, now * 1000);
    const due = prizeOf(e, s.entries, sum.payouts.rows), note = noteOf(e, sum.payouts.rows);
    const amount = b.amount == null || b.amount === '' ? due : Math.floor(Number(b.amount));
    if (!(amount >= 0)) throw err('Amount is not a number.');
    if (!amount && !note && !b.note) throw err('No prize for ' + C.ordinal(e.place) + ' place.');
    if (amount !== due && !str(b.note, 200)) throw err(`The prize for this place is ${C.peso(due)}. Write why the amount is different (e.g. deal).`);
    const method = b.method === 'chips' ? 'chips' : 'cash';
    const who = `${e.nick || e.name}${e.member_no ? ' #' + e.member_no : ''}`;
    // The winner proves who they are with their own member card; a guest (no card) needs a supervisor.
    let approvedBy = '';
    let viaRequest = null;
    if (e.member_id && !uid && b.request_id) {
      // No card: a supervisor approved this exact payment from their own login (Request approval).
      viaRequest = await env.DB.prepare("SELECT * FROM tourney_requests WHERE id=? AND tourney_id=?").bind(Number(b.request_id), id).first();
      if (!viaRequest || viaRequest.entry_id !== e.id || viaRequest.kind !== 'pay') throw err('Approval not found for this player.', 404);
      if (viaRequest.status !== 'approved') throw err(viaRequest.status === 'pending' ? 'Still waiting for the supervisor to approve.' : 'This approval was ' + viaRequest.status + '.', 409);
      if (viaRequest.amount !== amount || viaRequest.method !== method) throw err(`The supervisor approved ${C.peso(viaRequest.amount)} in ${viaRequest.method}. Pay exactly that, or ask again.`, 409);
      approvedBy = viaRequest.decided_by;
    } else if (role === 'master' && !uid) {
      approvedBy = str(user || 'owner', 60); // the owner's own account: no card, no request needed
    } else if (e.member_id && !uid && b.approved_by) {
      // No card: the Cage names the supervisor who approved paying without it (and confirms the approval on screen).
      approvedBy = okApprover(approvers, b.approved_by);
      if (!approvedBy) throw err('Choose the supervisor who approved paying without the member card.', 403);
    } else if (e.member_id) {
      if (!uid) throw err(`Tap ${e.nick || e.name}'s member card to confirm it is the winner, or choose the supervisor who approved paying without it.`);
      if (!card || !card.active || card.member_id !== e.member_id) throw err(`This card is not ${e.nick || e.name}'s member card. Prizes are paid only to the member.`, 403);
    } else {
      approvedBy = okApprover(approvers, b.approved_by);
      if (!approvedBy) throw err('A guest has no member card: choose the supervisor who checked the ID.');
    }
    const stmts = [];
    let cid = '';
    if (amount) {
      const ov = await overlayFor(env, now, user, !!s.cfg.test, id, s.t.name, amount, method, who);
      stmts.push(...ov.stmts);
      const c = cageStmts(env, now, user, !!s.cfg.test, { type: 'tourney_out', method, medium: method, amount, legs: [method === 'chips' ? { a: 'chip', m: 'chips', v: -amount } : { a: 'tour', m: 'cash', v: -amount }], pl: null, tourney: id,
        summary: `Tournament ${s.t.name} · prize ${C.ordinal(e.place)} place · ${who} · ${C.peso(amount)}${method === 'chips' ? ' in chips' : ''}${amount !== due ? ' (due ' + C.peso(due) + ': ' + str(b.note, 120) + ')' : ''}` });
      cid = [c.cid, ov.cid].filter(Boolean).join(','); stmts.push(...c.stmts);
    }
    stmts.push(env.DB.prepare("INSERT INTO tourney_tx(tourney_id,entry_id,member_id,kind,method,amount,contrib,fee,chips,at,actor,cage_id,list_price,discount,ticket_value,promo,note,approved_by,card_uid) VALUES(?,?,?,?,?,?,0,0,0,?,?,?,?,0,0,'',?,?,?)")
      .bind(id, e.id, e.member_id, 'payout', method, amount, now, str(user || '', 60), cid, due, amount !== due ? str(b.note, 200) : '', approvedBy, e.member_id ? uid : ''));
    // Ticket prizes of this place: one numbered ticket each, issued to the winner now and linked to this payment. A ticket for
    // one tournament is valid until that tournament's day and refused elsewhere; any other ticket runs the default time.
    // Prize items (gadgets …) get no ticket: they are on the prize receipt only.
    const row = sum.payouts.rows[e.place - 1], won = ((row && row.prizes) || []).filter((p) => p.kind === 'ticket' && p.value > 0);
    const prizeTickets = [];
    // The ticket was already handed out before the payout, entered as a presale (owner, 23 Dec 2026): that serial becomes the
    // prize ticket and its presale cash record is cancelled (nobody paid for it). Same day only: an earlier day is closed.
    const adopt = [...new Set((Array.isArray(b.adopt) ? b.adopt : []).map((x) => normSerial(x) || 'bad'))];
    if (adopt.includes('bad')) throw err('The ticket serial is not complete (like 26-12-019-U).');
    if (adopt.length > won.length || (adopt.length && s.cfg.test)) throw err(`This place wins ${won.length} ticket${won.length === 1 ? '' : 's'}.`);
    const taken = [];
    for (const serial of adopt) {
      const t = await ticketBySerial(env, serial);
      if (!t) throw err(`No ticket ${serial}. Check the number on the ticket.`, 404);
      if (t.status !== 'issued') throw err(`Ticket ${serial} is ${t.status}: it cannot be the prize ticket.`, 409);
      if (t.reason !== 'presale') throw err(`Ticket ${serial} is "${TICKET_REASONS[t.reason] || t.reason}", not a presale: it cannot become the prize ticket.`, 409);
      if (t.issued_day !== cageDay(now)) throw err(`Ticket ${serial} was sold on ${t.issued_day}. That cage day is closed, so its cash record cannot be cancelled here.`, 409);
      const pi = won.findIndex((p, i) => !taken[i] && p.value === t.value && (!t.for_tourney_id || t.for_tourney_id === (p.tourney_id || null)));
      if (pi < 0) throw err(`Ticket ${serial} (${C.peso(t.value)}${t.for_tourney ? ', for ' + t.for_tourney : ''}) is not the prize of this place.`, 409);
      if ((t.member_id || null) !== (e.member_id || null) && !b.adopt_other) throw err(`Ticket ${serial} is recorded for another person. Confirm that ${who} holds it.`, 409);
      taken[pi] = t;
    }
    if (won.length && !s.cfg.test) {
      const sns = await newSerials(env, now, won.length - adopt.length), today = cageDay(now);
      let next = 0;
      for (const [i, p] of won.entries()) {
        const forT = p.tourney_id ? await env.DB.prepare("SELECT id,name,day FROM tourneys WHERE id=? AND status NOT IN ('finished','cancelled') AND day>=?").bind(p.tourney_id, today).first() : null;
        const old = taken[i], sn = old ? null : sns[next++];
        const t = { serial: old ? old.serial : sn.serial, adopted: !!old, value: p.value, valid_to: forT ? forT.day : addDays(today, DEFAULT_DAYS), note: p.note || '', for_tourney: forT ? `${forT.name} (${forT.day})` : '' };
        prizeTickets.push(t);
        if (old) {
          stmts.unshift(env.DB.prepare("SELECT CASE WHEN (SELECT status||reason FROM tickets WHERE id=?)='issuedpresale' THEN 1 ELSE json('conflict') END").bind(old.id));
          stmts.push(env.DB.prepare("UPDATE tickets SET reason='prize',source=?,member_id=?,holder=?,note=?,valid_to=?,for_tourney_id=?,approved_by=?,paid_amount=0,cage_id='',tourney_id=?,entry_id=?,prize_tx_id=(SELECT MAX(id) FROM tourney_tx WHERE entry_id=? AND kind='payout') WHERE id=?")
            .bind(`${s.t.name} (${s.t.day}) · ${C.ordinal(e.place)} place`, e.member_id || null, str(e.name, 80), str(p.note || '', 200), t.valid_to, forT ? forT.id : null, approvedBy, id, e.id, e.id, old.id));
          stmts.push(...cageVoidStmts(env, now, user, old.cage_id, `Ticket ${old.serial} is a tournament prize (${s.t.name}, ${C.ordinal(e.place)} place), not a sale: no cash was paid`));
          stmts.push(auditStmt(env, now, user || 'staff', 'ticket.prize', `${old.serial} · ${C.peso(p.value)} · Presale → Tournament prize · ${who} · ${s.t.name} ${C.ordinal(e.place)} place · presale cash ${C.peso(old.paid_amount)} cancelled${(old.member_id || null) !== (e.member_id || null) ? ' · was recorded for another person' : ''}`, e.member_id));
          continue;
        }
        stmts.push(insertTicket(env, now, sn, { value: p.value, valid_to: t.valid_to, for_tourney_id: forT ? forT.id : null, reason: 'prize', source: `${s.t.name} (${s.t.day}) · ${C.ordinal(e.place)} place`, member_id: e.member_id, holder: e.name, note: p.note || '',
          issued_by: user, approved_by: approvedBy, tourney_id: id, entry_id: e.id, prizeFromLast: true }));
        stmts.push(auditStmt(env, now, user || 'staff', 'ticket.issue', `${t.serial} · ${C.peso(p.value)} each · Tournament prize · ${who} · ${s.t.name} ${C.ordinal(e.place)} place${forT ? ' · for ' + t.for_tourney : ''}`, e.member_id));
      }
    }
    stmts.push(env.DB.prepare('UPDATE tourney_entries SET prize=?,paid_at=?,paid_by=? WHERE id=?').bind(amount, now, str(user || '', 60), e.id));
    if (viaRequest) stmts.push(env.DB.prepare("UPDATE tourney_requests SET status='used' WHERE id=? AND status='approved'").bind(viaRequest.id));
    stmts.push(event(env, id, now, user, 'pay', `${who} · ${C.ordinal(e.place)} · ${C.peso(amount)}${note ? ' + ' + note : ''}${prizeTickets.length ? ' · ticket ' + prizeTickets.map((t) => t.serial).join(', ') : ''}${b.note ? ' · ' + str(b.note, 120) : ''}${viaRequest ? ` · no card, approved by ${viaRequest.decided_by} (request #${viaRequest.id}: ${viaRequest.reason})` : e.member_id && !uid && approvedBy ? ` · no card, approved by ${approvedBy}` : ''}`));
    return { stmts, result: { ok: true, amount, due, ticket: prizeTickets[0] || null, tickets: prizeTickets } };
  });
}

// Bounties a member has won and not collected: every player they knocked out (and their own, if they won).
export function bountiesOwed(entries, memberId, entryId) {
  const mine = new Set(entries.filter((e) => (memberId ? e.member_id === memberId : e.id === entryId)).map((e) => e.id));
  return entries.filter((v) => v.elim_by && mine.has(v.elim_by) && v.bounty > 0 && !v.bounty_paid_at && v.status !== 'void');
}
async function payBounty(env, id, now, user, b, role) {
  const eid = Number(b.entry_id); // any entry of the collecting player
  const uid = String(b.card_uid || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const card = uid ? await env.DB.prepare('SELECT member_id,active FROM member_cards WHERE uid=?').bind(uid).first() : null;
  const approvers = await approversOf(env);
  return mutate(env, id, now, user, async (s) => {
    const e = s.entries.find((x) => x.id === eid);
    if (!e) throw err('Entry not found.', 404);
    let approvedBy = '';
    if (role === 'master' && !uid) approvedBy = str(user || 'owner', 60); // the owner's own account: no card needed
    else if (e.member_id && !uid && b.approved_by) {
      approvedBy = okApprover(approvers, b.approved_by);
      if (!approvedBy) throw err('Choose the supervisor who approved paying without the member card.', 403);
    } else if (e.member_id) {
      if (!uid) throw err(`Tap ${e.nick || e.name}'s member card to collect the bounty, or choose the supervisor who approved paying without it.`);
      if (!card || !card.active || card.member_id !== e.member_id) throw err(`This card is not ${e.nick || e.name}'s member card. Bounties are paid only to the member.`, 403);
    } else { approvedBy = okApprover(approvers, b.approved_by); if (!approvedBy) throw err('A guest has no member card: choose the supervisor who checked the ID.'); }
    const owed = bountiesOwed(s.entries, e.member_id, e.id);
    if (!owed.length) throw err('No bounty to collect.');
    const amount = owed.reduce((a, v) => a + v.bounty, 0), method = b.method === 'chips' ? 'chips' : 'cash';
    const who = `${e.nick || e.name}${e.member_no ? ' #' + e.member_no : ''}`;
    const ov = await overlayFor(env, now, user, !!s.cfg.test, id, s.t.name, amount, method, who);
    const c = cageStmts(env, now, user, !!s.cfg.test, { type: 'tourney_out', method, medium: method, amount, legs: [method === 'chips' ? { a: 'chip', m: 'chips', v: -amount } : { a: 'tour', m: 'cash', v: -amount }], pl: null, tourney: id,
      summary: `Tournament ${s.t.name} · bounty × ${owed.length} · ${who} · ${C.peso(amount)}${method === 'chips' ? ' in chips' : ''} (${owed.map((v) => v.nick || v.name).join(', ')})` });
    const stmts = [
      env.DB.prepare("INSERT INTO tourney_tx(tourney_id,entry_id,member_id,kind,method,amount,contrib,fee,chips,at,actor,cage_id,list_price,discount,ticket_value,promo,note,approved_by,card_uid) VALUES(?,?,?,'bounty',?,?,0,0,0,?,?,?,?,0,0,'',?,?,?)")
        .bind(id, e.id, e.member_id, method, amount, now, str(user || '', 60), [c.cid, ov.cid].filter(Boolean).join(','), amount, owed.map((v) => v.nick || v.name).join(', ').slice(0, 200), approvedBy, e.member_id ? uid : ''),
      ...owed.map((v) => env.DB.prepare('UPDATE tourney_entries SET bounty_paid_at=?,bounty_tx=last_insert_rowid() WHERE id=?').bind(now, v.id)),
      ...ov.stmts, ...c.stmts,
      event(env, id, now, user, 'pay', `${who} · bounty × ${owed.length} · ${C.peso(amount)}`),
    ];
    return { stmts, result: { ok: true, amount, count: owed.length } };
  });
}

// The places on the screen were wrong (owner, 23 Dec 2026: the paper sheet is right): the first places are set in the order
// given; everybody else who had a place follows in the same order as before. Only once finished and before any prize is paid.
async function places(env, id, now, user, b, role) {
  const order = Array.isArray(b.order) ? b.order.map(Number) : [];
  const by = isManager(role) ? str(b.approved_by || user || 'manager', 60) : okApprover(await approversOf(env), b.approved_by);
  if (!by) throw err('Choose the supervisor who approved the change.', 403);
  return mutate(env, id, now, user, async (s) => {
    if (s.t.status !== 'finished') throw err('Finish the tournament first, then correct the places.', 409);
    if (s.cfg.bounty.amount) throw err('Not for bounty tournaments: reopen it and use Undo.', 409);
    if (s.tx.some((x) => x.kind === 'payout' && !x.voided)) throw err('A prize was paid already. Cancel that payment first, then correct the places.', 409);
    const who = (e) => `${e.nick || e.name}${e.member_no ? ' #' + e.member_no : ''}`, key = (e) => (e.member_id ? 'm' + e.member_id : 'e' + e.id);
    const top = order.map((x) => s.entries.find((e) => e.id === x && e.status !== 'void'));
    if (!top.length || top.some((e) => !e)) throw err('Choose a player for every place.');
    if (new Set(top.map(key)).size !== top.length) throw err('A player is chosen twice.');
    const rest = s.entries.filter((e) => e.place && e.status !== 'void' && !top.some((t) => key(t) === key(e))).sort((a, b2) => a.place - b2.place || a.id - b2.id);
    const stmts = [env.DB.prepare('UPDATE tourney_entries SET place=NULL,place_to=NULL WHERE tourney_id=?').bind(id)];
    top.forEach((e, i) => stmts.push(i ? env.DB.prepare("UPDATE tourney_entries SET place=?,status='busted',busted_at=COALESCE(busted_at,?) WHERE id=?").bind(i + 1, now, e.id)
      : env.DB.prepare("UPDATE tourney_entries SET place=1,status='active',busted_at=NULL,busted_level='' WHERE id=?").bind(e.id)));
    // Same-hand ties below keep sharing their places.
    let at = top.length;
    for (let i = 0; i < rest.length;) {
      let j = i; while (j < rest.length && rest[j].place === rest[i].place) j++;
      for (let k = i; k < j; k++) stmts.push(env.DB.prepare("UPDATE tourney_entries SET place=?,place_to=?,status='busted',busted_at=COALESCE(busted_at,?) WHERE id=?").bind(at + 1, j - i > 1 ? at + j - i : null, now, rest[k].id));
      at += j - i; i = j;
    }
    const before = s.entries.filter((e) => e.place && e.place <= top.length).sort((a, b2) => a.place - b2.place).map((e) => `${C.ordinal(e.place)} ${who(e)}`).join(', ');
    const text = `Places corrected: ${top.map((e, i) => `${C.ordinal(i + 1)} ${who(e)}`).join(', ')} · approved by ${by}`;
    stmts.push(event(env, id, now, user, 'places', text), auditStmt(env, now, user || 'staff', 'tournament.places', `${s.t.name} (${s.t.day}): ${text} · before: ${before}`));
    return { stmts, result: { ok: true, places: top.length + rest.length } };
  });
}

async function finish(env, id, now, user, b) {
  return mutate(env, id, now, user, async (s) => {
    if (s.t.status === 'finished') throw err('Already finished.');
    const active = s.entries.filter((e) => e.status === 'active' || e.status === 'waiting');
    let order = Array.isArray(b.order) ? b.order.map(Number) : [];
    if (active.length > 1) {
      if (order.length !== active.length || !active.every((e) => order.includes(e.id))) throw err(`${active.length} players are still in. Put them in finishing order (deal) or keep playing.`);
    } else order = active.map((e) => e.id);
    // "Champion" pressed on a screen that is out of date (an elimination was undone, or another player won): refuse.
    if (b.champion && (active.length !== 1 || active[0].id !== Number(b.champion))) throw err('This player is not the last one left. Reload.', 409);
    const stmts = order.map((eid, i) => env.DB.prepare("UPDATE tourney_entries SET place=?,place_to=NULL,status=CASE WHEN ?=0 THEN 'active' ELSE 'busted' END,busted_at=COALESCE(busted_at,?) WHERE id=?").bind(i + 1, i, now, eid));
    // Bounties: the winner keeps their own; in a deal, each remaining player keeps their own.
    if (s.cfg.bounty.amount) for (const eid of order) { const e = active.find((x) => x.id === eid); if (!e.elim_by) stmts.push(env.DB.prepare('UPDATE tourney_entries SET elim_by=?,bounty=? WHERE id=?').bind(eid, s.cfg.bounty.amount, eid)); }
    const clock = s.clock.running ? C.clockAction(s.cfg.levels, s.clock, 'pause', now * 1000) : s.clock;
    stmts.push(env.DB.prepare("UPDATE tourneys SET status='finished',finished_at=?,clock=? WHERE id=?").bind(now, JSON.stringify(clock), id));
    const sum = summarize(s, now * 1000);
    const finishIds = [];
    if (sum.service || sum.leaderboard) {
      const c = cageStmts(env, now, user, !!s.cfg.test, { type: 'tourney_adj', method: null, medium: null, amount: sum.service + sum.leaderboard, legs: [], pl: sum.service ? { cat: 'Tournament service fee', v: sum.service } : null, tourney: id,
        summary: `Tournament ${s.t.name} · kept from the prize pool: ${sum.service ? `Staff / Service fee ${C.peso(sum.service)} (${s.cfg.prize.servicePct}%)` : ''}${sum.service && sum.leaderboard ? ' · ' : ''}${sum.leaderboard ? `Leaderboard ${C.peso(sum.leaderboard)} (${s.cfg.prize.leaderboardPct}%)` : ''}` });
      stmts.push(...c.stmts); finishIds.push(c.cid);
    }
    if (sum.overlay) {
      const c = cageStmts(env, now, user, !!s.cfg.test, { type: 'tourney_adj', method: null, medium: null, amount: Math.abs(sum.overlay), legs: [], tourney: id,
        pl: { cat: sum.overlay > 0 ? 'Tournament overlay' : 'Tournament prize pool kept', v: -sum.overlay },
        summary: `Tournament ${s.t.name} · ${sum.overlay > 0 ? `overlay ${C.peso(sum.overlay)} (guarantee ${C.peso(sum.pool)}, players put in ${C.peso(sum.contributions)})` : `prize pool kept ${C.peso(-sum.overlay)}`}` });
      stmts.push(...c.stmts); finishIds.push(c.cid);
    }
    stmts.push(env.DB.prepare('UPDATE tourneys SET overlay_cage=? WHERE id=?').bind(finishIds.join(','), id));
    stmts.push(event(env, id, now, user, 'finish', order.length > 1 ? `Finished by deal: ${order.map((eid, i) => C.ordinal(i + 1) + ' ' + (active.find((e) => e.id === eid).nick || active.find((e) => e.id === eid).name)).join(' · ')}` : 'Tournament finished'));
    stmts.push(auditStmt(env, now, user || 'staff', 'tournament.finish', `${s.t.name}: ${sum.entries} entries, prize pool ${C.peso(sum.pool)}`));
    return { stmts };
  });
}

/* ---------------- public view (TV) ---------------- */
async function publicView(env, idParam, now) {
  let t;
  if (idParam && idParam !== 'latest') t = await env.DB.prepare("SELECT id FROM tourneys WHERE id=? AND status<>'cancelled'").bind(Number(idParam)).first();
  else t = await env.DB.prepare("SELECT id FROM tourneys WHERE status IN ('running','setup') AND COALESCE(json_extract(config,'$.test'),0)=0 ORDER BY CASE status WHEN 'running' THEN 0 ELSE 1 END, day DESC, updated_at DESC LIMIT 1").first()
    || await env.DB.prepare("SELECT id FROM tourneys WHERE status='finished' AND COALESCE(json_extract(config,'$.test'),0)=0 ORDER BY finished_at DESC LIMIT 1").first();
  if (!t) return { none: true, serverNow: now * 1000 };
  const s = await load(env, t.id), sum = summarize(s, now * 1000);
  const events = await all(env.DB.prepare("SELECT at,kind,detail FROM tourney_events WHERE tourney_id=? AND kind IN ('bust','win','move') ORDER BY id DESC LIMIT 6").bind(t.id));
  // Seats board: nickname (2nd Entry …) and member number.
  const ext = C.extrasByEntry(s.tx, s.entries);
  const eno = C.entryNumbers(s.entries), tvName = (e) => publicNick(e) + C.entryTag(eno.get(e.id) || 1);
  const map = C.seatMap(s.cfg.tables, s.entries.filter((e) => e.status === 'active').map((e) => ({ id: e.id, table: e.tbl, seat: e.seat, nick: tvName(e), no: e.member_no || '', x: C.extrasText(ext.get(e.id), s.cfg.rebuy.label) })));
  const busted = s.entries.filter((e) => e.status === 'busted' && e.busted_at).sort((a, b) => b.busted_at - a.busted_at).slice(0, 8).map((e) => ({ nick: publicNick(e), place: e.place, place_to: e.place_to }));
  return {
    id: s.t.id, name: s.t.name, day: s.t.day, status: s.t.status, version: s.t.version, serverNow: now * 1000,
    test: !!s.cfg.test, subtitle: s.cfg.subtitle, startTime: s.cfg.startTime, minPlayers: s.cfg.minPlayers, footer: s.cfg.display.footer, announcement: s.cfg.announcement, h4h: s.cfg.h4h,
    levels: s.cfg.levels, clock: s.clock, lateRegIdx: s.cfg.lateRegIdx, regClosed: s.cfg.regClosed,
    rebuyLabel: s.cfg.rebuy.label, rebuyOn: s.cfg.rebuy.enabled, addonOn: s.cfg.addon.enabled,
    buyin: s.cfg.buyin, rebuy: { contrib: s.cfg.rebuy.contrib, fee: s.cfg.rebuy.fee, stack: s.cfg.rebuy.stack }, addon: { contrib: s.cfg.addon.contrib, fee: s.cfg.addon.fee, stack: s.cfg.addon.stack },
    stats: { remaining: sum.remaining, entries: sum.entries, buyins: sum.buyins, rebuys: sum.rebuys, addons: sum.addons, chips: sum.chips, avg: sum.avg, paid: sum.payouts.places, pool: sum.pool, guaranteed: s.cfg.prize.mode === 'guaranteed' ? s.cfg.prize.guarantee : 0 },
    payouts: sum.payouts.rows.map((r) => ({ amount: r.amount, note: r.note })),
    tables: s.cfg.tables.filter((x) => x.open).map((x) => ({ name: x.name, seats: Array.from({ length: x.seats }, (_, i) => { const p = map.get(x.name).get(i + 1); return p ? { n: p.nick, no: p.no, x: p.x } : ''; }) })),
    winner: (() => { const w = s.entries.find((e) => e.place === 1 && e.status !== 'void'); return w ? publicNick(w) : ''; })(),
    waiting: waitingOf(s.entries).map(tvName),
    busted, events: events.map((e) => ({ at: e.at, kind: e.kind, detail: e.kind === 'move' ? '' : e.detail })),
  };
}

/* ---------------- Telegram notices (public, no names) ---------------- */
// What the Telegram bot needs to announce today's tournaments: start time, clock, seats, late registration.
export function notifyInfo(s, nowMs) {
  const sum = summarize(s, nowMs), cfg = s.cfg, L = cfg.levels, at = sum.at, it = L[at.idx] || {};
  const sc = C.schedule(cfg, s.t.day);
  const open = cfg.tables.filter((t) => t.open);
  const left = C.lateRegLeft(L, cfg, at);
  const levelNo = it.type === 'break' ? 0 : L.slice(0, at.idx + 1).filter((x) => x.type !== 'break').length;
  return {
    id: s.t.id, name: s.t.name, day: s.t.day, status: s.t.status, startTime: cfg.startTime, startAt: sc ? sc.start : null,
    started: at.started, startedAt: s.clock.startedAt || null, running: at.running, idx: at.idx, label: C.itemLabel(L, at.idx), levelNo,
    isBreak: it.type === 'break', blinds: C.blindsText(it),
    lateRegIdx: cfg.lateRegIdx, lateRegLabel: C.lateRegText(L, cfg.lateRegIdx), regOpen: sum.regOpen,
    regEndsAt: !sum.regOpen || cfg.lateRegIdx < 0 ? null : at.started ? (left != null ? nowMs + left : null) : sc ? sc.regEnd : null,
    seated: sum.seated, remaining: sum.remaining, waiting: sum.waiting, tableSeats: open.map((t) => t.seats), totalSeats: open.reduce((a, t) => a + t.seats, 0),
    guarantee: cfg.prize.mode === 'guaranteed' ? cfg.prize.guarantee : 0, pool: sum.pool,
    buyin: cfg.buyin.contrib + cfg.buyin.fee + cfg.bounty.amount, stack: cfg.buyin.stack,
  };
}
async function notifyList(env, now) {
  const today = manilaDay(now), yesterday = manilaDay(now - 86400);
  const rows = await all(env.DB.prepare("SELECT id FROM tourneys WHERE status IN ('setup','running') AND day IN (?,?) ORDER BY id").bind(today, yesterday));
  const out = [];
  for (const r of rows) out.push(notifyInfo(await load(env, r.id), now * 1000));
  return { serverNow: now * 1000, tournaments: out };
}
export async function handleTournamentNotify(req, env, now, reply) { return reply(await notifyList(env, now)); }

/* ---------------- full view (staff) ---------------- */
async function fullView(env, id, now) {
  const s = await load(env, id), sum = summarize(s, now * 1000);
  const events = await all(env.DB.prepare('SELECT id,at,actor,kind,detail FROM tourney_events WHERE tourney_id=? ORDER BY id DESC LIMIT 200').bind(id));
  const counts = (eid, k) => s.tx.filter((x) => x.entry_id === eid && !x.voided && x.kind === k).reduce((a, x) => a + C.units(x), 0);
  return {
    serverNow: now * 1000,
    tourney: { id: s.t.id, name: s.t.name, day: s.t.day, status: s.t.status, series_id: s.t.series_id, version: s.t.version, created_at: s.t.created_at, finished_at: s.t.finished_at },
    config: s.cfg, clock: s.clock, summary: sum,
    advice: C.floorAdvice(s.cfg.tables, s.entries.filter((e) => e.status === 'active').map((e) => ({ id: e.id, table: e.tbl, seat: e.seat })), { ...s.cfg.balance, regOpen: sum.regOpen }),
    entries: s.entries.map((e) => ({ ...e, rebuys: counts(e.id, 'rebuy'), addons: counts(e.id, 'addon'), due: prizeOf(e, s.entries, sum.payouts.rows), due_note: noteOf(e, sum.payouts.rows) })),
    tx: s.tx.slice(-3000).reverse(), events, approvers: await approversOf(env),
    prize_tickets: await all(env.DB.prepare("SELECT prize_tx_id,serial,value,valid_to,note FROM tickets WHERE tourney_id=? AND prize_tx_id IS NOT NULL").bind(id)).catch(() => []),
    requests: await all(env.DB.prepare("SELECT * FROM tourney_requests WHERE tourney_id=? AND status IN ('pending','approved') ORDER BY id DESC LIMIT 50").bind(id)).catch(() => []),
  };
}

/* ---------------- series, leaderboard, member history ---------------- */
function cleanPoints(p) {
  const o = p && typeof p === 'object' ? p : {};
  if (o.type === 'table') return { type: 'table', table: (Array.isArray(o.table) ? o.table : []).slice(0, 100).map((v) => Math.max(0, Number(v) || 0)), itmOnly: !!o.itmOnly };
  return { type: 'formula', mult: Math.min(1000, Math.max(1, Number(o.mult) || 10)), itmOnly: !!o.itmOnly };
}
async function results(env, where, ...args) {
  const ts = await all(env.DB.prepare(`SELECT * FROM tourneys WHERE status IN ('running','finished') AND COALESCE(json_extract(config,'$.test'),0)=0 ${where} ORDER BY day,id`).bind(...args));
  const out = [];
  // Prize tickets that expired unused (owner, 28 Dec 2026): never paid out, so their value comes off that tournament's overlay.
  const exp = new Map((ts.length ? await all(env.DB.prepare("SELECT tourney_id id, SUM(value) v FROM tickets WHERE reason='prize' AND tourney_id IS NOT NULL AND (status='expired' OR (status='issued' AND valid_to<?)) GROUP BY tourney_id").bind(cageDay(Math.floor(Date.now() / 1000)))) : []).map((r) => [r.id, r.v]));
  for (const t of ts) {
    const s = await load(env, t.id), sum = summarize(s, Date.now());
    sum.prizeExpired = exp.get(t.id) || 0; sum.overlayCost = sum.overlay - sum.prizeExpired;
    out.push({ t, s, sum });
  }
  return out;
}
async function leaderboard(env, seriesId) {
  const series = await env.DB.prepare('SELECT * FROM tourney_series WHERE id=?').bind(seriesId).first();
  if (!series) throw err('Series not found.', 404);
  const rule = cleanPoints(JSON.parse(series.points || '{}'));
  const rows = new Map();
  const list = await results(env, 'AND series_id=?', seriesId);
  for (const { t, s, sum } of list) {
    const byMember = new Map();
    for (const e of s.entries) if (e.member_id && e.status !== 'void') { const x = byMember.get(e.member_id) || []; x.push(e); byMember.set(e.member_id, x); }
    for (const [mid, es] of byMember) {
      const r = rows.get(mid) || { member_id: mid, member_no: es[0].member_no, name: es[0].name, nick: es[0].nick, nationality: es[0].nationality, points: 0, played: 0, entries: 0, itm: 0, wins: 0, best: null, prize: 0 };
      const placed = es.filter((e) => e.place).sort((a, b) => a.place - b.place)[0];
      const n = s.tx.filter((x) => !x.voided && (x.kind === 'buyin' || x.kind === 'rebuy') && es.some((e) => e.id === x.entry_id)).length;
      r.played++; r.entries += n;
      r.prize += es.reduce((a, e) => a + (e.prize || 0), 0);
      if (placed && t.status === 'finished') {
        r.points = Math.round((r.points + C.pointsFor(rule, sum.entries, placed.place, sum.payouts.places)) * 10) / 10;
        if (placed.place <= sum.payouts.places) r.itm++;
        if (placed.place === 1) r.wins++;
        if (r.best == null || placed.place < r.best) r.best = placed.place;
      }
      rows.set(mid, r);
    }
  }
  return { series: { ...series, points: rule }, tournaments: list.map(({ t, sum }) => ({ id: t.id, name: t.name, day: t.day, status: t.status, entries: sum.entries, pool: sum.pool })), rows: [...rows.values()].sort((a, b) => b.points - a.points || b.prize - a.prize || a.name.localeCompare(b.name)) };
}
async function memberHistory(env, no) {
  const m = await env.DB.prepare('SELECT * FROM members WHERE member_no=? COLLATE NOCASE').bind(normNo(no)).first();
  if (!m) throw err('Member not found.', 404);
  const ids = await all(env.DB.prepare("SELECT DISTINCT e.tourney_id FROM tourney_entries e JOIN tourneys t ON t.id=e.tourney_id WHERE e.member_id=? AND e.status<>'void' AND COALESCE(json_extract(t.config,'$.test'),0)=0").bind(m.id));
  const series = new Map((await all(env.DB.prepare('SELECT * FROM tourney_series'))).map((x) => [x.id, x]));
  const out = [];
  for (const { tourney_id } of ids) {
    const s = await load(env, tourney_id);
    if (s.t.status === 'cancelled') continue;
    const sum = summarize(s, Date.now());
    const es = s.entries.filter((e) => e.member_id === m.id && e.status !== 'void');
    const placed = es.filter((e) => e.place).sort((a, b) => a.place - b.place)[0];
    const sr = s.t.series_id && series.get(s.t.series_id);
    out.push({ id: s.t.id, name: s.t.name, day: s.t.day, status: s.t.status, series: sr ? sr.name : '', field: sum.entries, paid_places: sum.payouts.places,
      entries: s.tx.filter((x) => !x.voided && (x.kind === 'buyin' || x.kind === 'rebuy') && es.some((e) => e.id === x.entry_id)).reduce((a, x) => a + C.units(x), 0),
      addons: s.tx.filter((x) => !x.voided && x.kind === 'addon' && es.some((e) => e.id === x.entry_id)).reduce((a, x) => a + C.units(x), 0),
      spent: s.tx.filter((x) => !x.voided && x.kind !== 'payout' && es.some((e) => e.id === x.entry_id)).reduce((a, x) => a + x.amount, 0),
      place: placed ? placed.place : null, place_to: placed ? placed.place_to : null, prize: es.reduce((a, e) => a + (e.prize || 0), 0),
      points: placed && sr && s.t.status === 'finished' ? C.pointsFor(cleanPoints(JSON.parse(sr.points || '{}')), sum.entries, placed.place, sum.payouts.places) : 0 });
  }
  out.sort((a, b) => b.day.localeCompare(a.day) || b.id - a.id);
  return { member: { member_no: m.member_no, name: displayName(m), nickname: m.nickname, nationality: m.nationality }, results: out,
    totals: { played: out.length, itm: out.filter((r) => r.place && r.place <= r.paid_places).length, wins: out.filter((r) => r.place === 1).length, prize: out.reduce((a, r) => a + r.prize, 0), spent: out.reduce((a, r) => a + r.spent, 0) } };
}

/* ---------------- paper sheet ---------------- */
// A tournament run on paper is typed in afterwards: who played, rebuys, add-ons, the finishing places and the prizes
// paid. It is saved as a finished tournament so it shows in each member's results, the leaderboard and the reports.
// The cash was already handled at the table / cage that day, so nothing is written to the cage books.
// Registration fee: charged once per player, on their first rebuy (or their first paid entry when there is no rebuy).
export function paperPlan(b) {
  const int = (v, max = 1e9) => Math.min(max, Math.max(0, Math.floor(Number(v) || 0)));
  const buyin = { contrib: int(b.buyin && b.buyin.contrib), fee: int(b.buyin && b.buyin.fee) };
  const rebuy = { contrib: int(b.rebuy && b.rebuy.contrib), fee: int(b.rebuy && b.rebuy.fee) };
  const addon = { contrib: int(b.addon && b.addon.contrib), fee: int(b.addon && b.addon.fee) };
  const feeOnce = b.fee_once !== false;
  const rows = (Array.isArray(b.players) ? b.players : []).slice(0, 300).map((p, i) => ({
    i, member_no: str(p && p.member_no, 20), guest_name: str(p && p.guest_name, 60),     rebuys: int(p && p.rebuys, 99), addons: int(p && p.addons, 9), place: int(p && p.place, 500) || null, prize: int(p && p.prize) }));
  if (!rows.length) throw err('Add the players from the sheet.');
  for (const r of rows) if (!r.member_no && !r.guest_name) throw err(`Row ${r.i + 1}: choose the member (or type a guest name).`);
  const places = rows.filter((r) => r.place).sort((a, b2) => a.place - b2.place);
  places.forEach((r, k) => { if (r.place !== k + 1) throw err(`Places must be 1, 2, 3… without gaps or repeats (check ${C.ordinal(r.place)}).`); });
  if (rows.some((r) => r.prize && !r.place)) throw err('A prize needs a place.');
  const txs = rows.map((r) => {
    const list = [{ kind: 'buyin', contrib: buyin.contrib, fee: buyin.fee }];
    for (let k = 0; k < r.rebuys; k++) list.push({ kind: 'rebuy', contrib: rebuy.contrib, fee: feeOnce ? 0 : rebuy.fee });
    for (let k = 0; k < r.addons; k++) list.push({ kind: 'addon', contrib: addon.contrib, fee: addon.fee });
    if (feeOnce && rebuy.fee) { const first = list.find((x) => x.kind === 'rebuy'); if (first) first.fee += rebuy.fee; }
    return list.map((x) => ({ ...x, amount: x.contrib + x.fee }));
  });
  const all2 = txs.flat();
  const totals = { players: rows.length, buyins: rows.length, rebuys: rows.reduce((a, r) => a + r.rebuys, 0), addons: rows.reduce((a, r) => a + r.addons, 0),
    collected: all2.reduce((a, x) => a + x.amount, 0), fees: all2.reduce((a, x) => a + x.fee, 0), pool: all2.reduce((a, x) => a + x.contrib, 0), prizes: rows.reduce((a, r) => a + r.prize, 0) };
  return { buyin, rebuy, addon, feeOnce, rows, txs, places, totals };
}

async function paperRecord(env, now, user, role, b) {
  if (!isManager(role)) throw err('Only a manager can type in a tournament from the paper sheet.', 403);
  const plan = paperPlan(b);
  const members = [];
  for (const r of plan.rows) {
    if (!r.member_no) { members.push(null); continue; }
    const m = await env.DB.prepare('SELECT * FROM members WHERE member_no=? COLLATE NOCASE').bind(normNo(r.member_no)).first();
    if (!m) throw err(`Row ${r.i + 1}: member ${r.member_no} not found.`, 404);
    if (members.some((x) => x && x.id === m.id)) throw err(`${displayName(m)} #${m.member_no} is on the sheet twice: put the rebuys / add-ons on one row.`);
    members.push(m);
  }
  let id = Number(b.tourney_id) || 0, created = false, base = C.defaultConfig(), name = str(b.name, 80), day = DAY.test(b.day || '') ? b.day : '', seriesId = b.series_id ? Number(b.series_id) : null;
  if (id) {
    const t = await env.DB.prepare('SELECT * FROM tourneys WHERE id=?').bind(id).first();
    if (!t) throw err('Tournament not found.', 404);
    const used = await env.DB.prepare("SELECT (SELECT COUNT(*) FROM tourney_tx WHERE tourney_id=? AND voided=0) tx, (SELECT COUNT(*) FROM tourney_entries WHERE tourney_id=? AND status<>'void') en").bind(id, id).first();
    if (t.status !== 'setup' || used.tx || used.en) throw err('That tournament already has players or money in the system: choose "new tournament" instead.', 409);
    base = JSON.parse(t.config); name = name || t.name; day = day || t.day; if (b.series_id === undefined) seriesId = t.series_id;
  }
  if (!name) throw err('Name the tournament.');
  if (!day) throw err('Day is YYYY-MM-DD.');
  const guarantee = Math.max(0, Math.floor(Number(b.guarantee) || 0));
  const cfg = C.cleanConfig({ ...base,
    buyin: { ...base.buyin, contrib: plan.buyin.contrib, fee: plan.buyin.fee },
    rebuy: { ...base.rebuy, enabled: plan.totals.rebuys > 0 || base.rebuy.enabled, contrib: plan.rebuy.contrib, fee: plan.rebuy.fee },
    addon: { ...base.addon, enabled: plan.totals.addons > 0 || base.addon.enabled, contrib: plan.addon.contrib, fee: plan.addon.fee, max: Math.max(1, ...plan.rows.map((r) => r.addons)) },
    prize: { ...base.prize, mode: guarantee ? 'guaranteed' : 'normal', guarantee, gtdTable: [], tickets: [] },
    payoutOverride: plan.places.length ? plan.places.map((r) => ({ amount: r.prize, note: '' })) : null,
    regClosed: true, announcement: '', h4h: false });
  if (cfg.payoutOverride) cfg.payoutOverrideBy = { name: 'Paper sheet', at: now };
  const actor = str(user || 'staff', 60), note = str(b.note, 200);
  const clock = { idx: 0, running: false, remaining: C.itemMs(cfg.levels[0]), endsAt: null, startedAt: null };
  const stmts = [];
  if (id) stmts.push(env.DB.prepare("UPDATE tourneys SET name=?,day=?,series_id=?,status='finished',config=?,clock=?,version=version+1,updated_at=?,finished_at=? WHERE id=?").bind(name, day, seriesId, JSON.stringify(cfg), JSON.stringify(clock), now, now, id));
  else {
    const r = await env.DB.prepare("INSERT INTO tourneys(series_id,name,day,status,config,clock,version,created_at,created_by,updated_at,finished_at) VALUES(?,?,?,'finished',?,?,1,?,?,?,?) RETURNING id")
      .bind(seriesId, name, day, JSON.stringify(cfg), JSON.stringify(clock), now, actor, now, now).first();
    id = r.id; created = true;
  }
  plan.rows.forEach((r, k) => {
    const m = members[k];
    const placed = !!r.place, won = placed && r.place === 1;
    stmts.push(env.DB.prepare('INSERT INTO tourney_entries(tourney_id,member_id,member_no,name,nick,nationality,status,tbl,seat,place,place_to,busted_at,prize,paid_at,paid_by,created_at,created_by) VALUES(?,?,?,?,?,?,?,?,0,?,NULL,?,?,?,?,?,?)')
      .bind(id, m ? m.id : null, m ? m.member_no : '', m ? displayName(m) : r.guest_name, m ? m.nickname || '' : '', m ? m.nationality || '' : '', won ? 'active' : 'busted', '', r.place, won ? null : now, r.prize, r.prize ? now : null, r.prize ? actor : '', now, actor));
    for (const x of plan.txs[k]) {
      stmts.push(env.DB.prepare("INSERT INTO tourney_tx(tourney_id,entry_id,member_id,kind,method,amount,contrib,fee,chips,at,actor,cage_id,list_price,discount,ticket_value,promo,note,approved_by,bounty,card_uid) VALUES(?,(SELECT MAX(id) FROM tourney_entries WHERE tourney_id=?),?,?,?,?,?,?,0,?,?,'',?,0,0,'',?,'',0,'')")
        .bind(id, id, m ? m.id : null, x.kind, x.amount ? 'cash' : 'free', x.amount, x.contrib, x.fee, now, actor, x.amount, 'Paper sheet'));
    }
    if (r.prize) stmts.push(env.DB.prepare("INSERT INTO tourney_tx(tourney_id,entry_id,member_id,kind,method,amount,contrib,fee,chips,at,actor,cage_id,list_price,discount,ticket_value,promo,note,approved_by,bounty,card_uid) VALUES(?,(SELECT MAX(id) FROM tourney_entries WHERE tourney_id=?),?,'payout','cash',?,0,0,0,?,?,'',?,0,0,'','Paper sheet','',0,'')")
      .bind(id, id, m ? m.id : null, r.prize, now, actor, r.prize));
  });
  const T = plan.totals;
  stmts.push(event(env, id, now, actor, 'setup', `Typed in from the paper sheet: ${T.players} players, ${T.rebuys} rebuys, ${T.addons} add-ons, collected ${C.peso(T.collected)} (fees ${C.peso(T.fees)}, prize pool ${C.peso(T.pool)}), prizes ${C.peso(T.prizes)} to ${plan.places.length} places · not added to the cage books${note ? ' · ' + note : ''}`));
  stmts.push(auditStmt(env, now, actor, 'tournament.paper', `${name} (${day}) typed in from the paper sheet: ${T.players} players, prizes ${C.peso(T.prizes)}`));
  // Each player's money and prize rows follow their entry, so they point at the newest entry of this tournament.
  try { await env.DB.batch(stmts); }
  catch (e) { if (created) await env.DB.prepare('DELETE FROM tourneys WHERE id=?').bind(id).run(); throw e; }
  return { ok: true, id, totals: T };
}

/* ---------------- router ---------------- */
export const isTournamentPath = (p) => p === '/tournament' || p.startsWith('/tournament/');

export async function handleTournamentPublic(req, env, now, reply) {
  try { return reply(await publicView(env, new URL(req.url).searchParams.get('id'), now)); }
  catch (e) { if (e && e.status) return reply({ error: e.message }, e.status); throw e; }
}

export async function handleTournament(req, env, path, now, reply, user, role) {
  try { return await route(req, env, path, now, reply, user, role); }
  catch (e) { if (e && e.status) return reply({ error: e.message }, e.status); throw e; }
}

async function body(req) { const t = await req.text(); if (t.length > 300000) throw err('Too large', 413); return t ? JSON.parse(t) : {}; }

/* ---------------- money report (Admin → Tournament Report) ---------------- */
// Counted from the first day the tournament system ran for money (12/8/2026). Test tournaments are left out.
const REPORT_FROM = '2026-12-08';
export function tourneyMoney(s, sum) {
  const live = s.tx.filter((x) => !x.voided && ['buyin', 'rebuy', 'addon'].includes(x.kind));
  let regFee = 0, discount = 0, tickets = 0, ticketValue = 0, waived = 0, free = 0;
  for (const x of live) {
    const paid = x.method === 'cash' || x.method === 'chips' ? x.amount : 0, part = x.contrib + (x.bounty || 0);
    // fee: presale tickets' fee part + the fee in a cash / chips second half; amount = that cash / chips (0 when tickets only)
    if (x.method === 'ticket') { tickets += (String(x.note || '').match(/Ticket \d/g) || [1]).length; ticketValue += x.ticket_value || 0; regFee += x.fee || 0; continue; }
    if (x.method === 'free') free++;
    if (x.promo === 'feewaived') waived++;
    regFee += Math.max(0, paid - part);
    if (paid) discount += Math.max(0, part - paid);
  }
  const pagcor = Math.round(regFee * 25) / 100, cdc = Math.round(regFee * 5) / 100, regNet = Math.round((regFee - pagcor - cdc) * 100) / 100;
  const g = s.cfg.prize || {};
  return { regFee, pagcor, cdc, regNet, discount, tickets, ticketValue, waived, free,
    servicePct: Number(g.servicePct) || 0, leaderboardPct: Number(g.leaderboardPct) || 0, guarantee: g.mode === 'guaranteed' ? Math.floor(Number(g.guarantee) || 0) : 0,
    buyinPrice: (s.cfg.buyin.contrib || 0) + (s.cfg.buyin.fee || 0),
    prizeExpired: sum.prizeExpired || 0, overlayCost: sum.overlay - (sum.prizeExpired || 0),
    earnings: Math.round((regNet + sum.service - sum.overlay + (sum.prizeExpired || 0) - discount) * 100) / 100 };
}
const quarterOf = (day) => `${day.slice(0, 4)}-Q${Math.floor((Number(day.slice(5, 7)) - 1) / 3) + 1}`;
function quarterRange(q) { const y = q.slice(0, 4), n = Number(q.slice(-1)), m1 = (n - 1) * 3 + 1, m3 = m1 + 2; const last = new Date(Date.UTC(Number(y), m3, 0)).getUTCDate();
  return { from: `${y}-${String(m1).padStart(2, '0')}-01`, to: `${y}-${String(m3).padStart(2, '0')}-${String(last).padStart(2, '0')}` }; }
async function monthReport(env, month, now) {
  if (!/^\d{4}-\d{2}$/.test(month)) throw err('Month like 2026-12.');
  const from = month + '-01' < REPORT_FROM ? REPORT_FROM : month + '-01', to = month + '-31';
  const row = ({ t, s, sum }) => { const m = tourneyMoney(s, sum);
    return { id: t.id, name: t.name, day: t.day, status: t.status, players: sum.players, buyins: sum.buyins, rebuys: sum.rebuys, addons: sum.addons, entries: sum.entries,
      contributions: sum.contributions, service: sum.service, leaderboard: sum.leaderboard, net: sum.net, overlay: sum.overlay, pool: sum.pool, paidOut: sum.paidOut,
      bountyIn: sum.bountyIn, bountyPaid: sum.bountyPaid, places: sum.payouts.places, ...m }; };
  const raw = month + '-31' < REPORT_FROM ? [] : await results(env, 'AND day>=? AND day<=?', from, to);
  const list = raw.map(row);
  // Different players over the month: a member once, a guest by name.
  const who = new Set(), visits = new Map();
  for (const { s } of raw) { const here = new Set(); for (const e of s.entries) { if (e.status === 'void') continue; here.add(e.member_id ? 'm' + e.member_id : 'g' + String(e.name || '').trim().toLowerCase()); } for (const k of here) { who.add(k); visits.set(k, (visits.get(k) || 0) + 1); } }
  const keys = ['players', 'buyins', 'rebuys', 'addons', 'entries', 'contributions', 'service', 'leaderboard', 'net', 'overlay', 'prizeExpired', 'overlayCost', 'pool', 'paidOut', 'bountyIn', 'bountyPaid', 'regFee', 'pagcor', 'cdc', 'regNet', 'discount', 'tickets', 'ticketValue', 'waived', 'free', 'earnings'];
  const totals = Object.fromEntries(keys.map((k) => [k, Math.round(list.reduce((a, r) => a + (Number(r[k]) || 0), 0) * 100) / 100]));
  // Player board: what each player put in (buy-ins, re-entries, add-ons) and won (prizes + bounties) over the month.
  const P = new Map();
  for (const { s, sum } of raw) {
    const live = s.tx.filter((x) => !x.voided);
    for (const e of s.entries) {
      if (e.status === 'void') continue;
      const k = e.member_id ? 'm' + e.member_id : 'g' + String(e.name || '').trim().toLowerCase();
      const p = P.get(k) || { key: k, member_id: e.member_id || null, member_no: e.member_no || '', name: e.nick || e.name || '', guest: !e.member_id, tournaments: new Set(), buyins: 0, rebuys: 0, addons: 0, spent: 0, won: 0, itm: 0 };
      p.tournaments.add(s.t.id);
      for (const x of live.filter((y) => y.entry_id === e.id)) {
        if (x.kind === 'buyin' || x.kind === 'rebuy' || x.kind === 'addon') { p[x.kind + 's'] += C.units(x); p.spent += x.method === 'ticket' ? (x.ticket_value || 0) + (x.amount || 0) : x.amount; }
        if (x.kind === 'bounty') p.won += x.amount;
      }
      const pr = e.place ? prizeOf(e, s.entries, sum.payouts.rows) : 0;
      if (pr > 0 || (e.place && noteOf(e, sum.payouts.rows))) p.itm++;
      p.won += pr;
      P.set(k, p);
    }
  }
  const ids = [...P.values()].filter((p) => p.member_id).map((p) => p.member_id);
  const withPhoto = new Set(ids.length ? (await all(env.DB.prepare(`SELECT member_id FROM member_photos WHERE member_id IN (${ids.map(() => '?').join(',')})`).bind(...ids))).map((r) => r.member_id) : []);
  const players = [...P.values()].map((p) => ({ member_no: p.member_no, name: p.name, guest: p.guest, has_photo: withPhoto.has(p.member_id), played: p.tournaments.size, buyins: p.buyins, rebuys: p.rebuys, addons: p.addons,
    spent: p.spent, won: p.won, profit: p.won - p.spent, itm: p.itm, itmRate: p.tournaments.size ? Math.round(p.itm / p.tournaments.size * 1000) / 10 : 0 }));
  totals.tournaments = list.length; totals.uniquePlayers = who.size; totals.repeatPlayers = [...visits.values()].filter((n) => n > 1).length;
  // Leaderboard: a quarterly prize; its pool is the leaderboard share of every tournament in the quarter, compared with the guarantee.
  const q = quarterOf(month + '-01'), qr = quarterRange(q), qFrom = qr.from < REPORT_FROM ? REPORT_FROM : qr.from;
  const ql = qr.to < REPORT_FROM ? [] : (await results(env, 'AND day>=? AND day<=?', qFrom, qr.to));
  const lb = await env.DB.prepare('SELECT guarantee FROM tourney_lb WHERE quarter=?').bind(q).first().catch(() => null);
  const collected = ql.reduce((a, x) => a + x.sum.leaderboard, 0), guarantee = lb ? lb.guarantee : 0;
  // Tickets of the month: the cost of the free tickets used (their full value, as in Rewards) (Admin → Tickets shows them one by one). Not in Earnings: their
  // value is booked in Rewards when they are issued.
  const tk = await monthTickets(env, month, Math.floor(now)), costOf = new Map(tk.by_tournament.map((x) => [x.id, x.cost]));
  for (const r of list) r.ticketCost = costOf.get(r.id) || 0;
  totals.ticketCost = tk.totals.cost;
  return { month, from, to, tournaments: list, totals, players, tickets: { totals: tk.totals, brought: tk.brought, by_reason: tk.by_reason },
    quarter: { quarter: q, from: qFrom, to: qr.to, tournaments: ql.length, collected, guarantee, short: Math.max(0, guarantee - collected) }, today: manilaDay(now) };
}

/* ---------------- payout table for PAGCOR (Admin → Tournament Report → Payout table) ---------------- */
// Finished tournaments of a range, place by place: the cash really paid (or due when not paid yet) and the non-cash prizes with
// their value. No player names. Test tournaments are left out.
async function payoutTable(env, from, to) {
  if (!DAY.test(from || '') || !DAY.test(to || '') || from > to) throw err('Choose a from and a to day.');
  if (Date.parse(to) - Date.parse(from) > 92 * 86400000) throw err('Choose at most 3 months.');
  // Paid with a ticket = no cash received (owner, 28 Dec 2026), except presale tickets: the guest paid those in advance.
  const presale = new Set((await all(env.DB.prepare("SELECT k.used_tx_id id FROM tickets k JOIN tourneys t ON t.id=k.used_tourney_id WHERE k.reason='presale' AND k.status='used' AND t.day>=? AND t.day<=?").bind(from, to))).map((x) => x.id));
  const list = (await results(env, 'AND day>=? AND day<=?', from, to)).filter(({ t }) => t.status === 'finished').map(({ t, s, sum }) => {
    const rows = sum.payouts.rows, paid = new Map(), live = s.tx.filter((x) => !x.voided);
    for (const x of live) if (x.kind === 'payout') paid.set(x.entry_id, (paid.get(x.entry_id) || 0) + x.amount);
    const cash = rows.map((r) => Number(r.amount) || 0), ents = s.entries.filter((e) => e.status !== 'void' && e.place).sort((a, b) => a.id - b.id), seen = new Map();
    for (const e of ents) {
      // Players out in the same hand share places: the first of them takes the first of these places.
      const k = seen.get(e.place) || 0, i = e.place - 1 + k; seen.set(e.place, k + 1);
      if (i < rows.length) cash[i] = paid.has(e.id) ? paid.get(e.id) : prizeOf(e, s.entries, rows);
    }
    const b = s.cfg.buyin || {}, g = s.cfg.prize || {};
    // A Double paid half by ticket and half in cash counts as one by ticket.
    const byTicket = (k) => live.filter((x) => x.kind === k && x.method === 'ticket' && !presale.has(x.id)).reduce((a, x) => a + (C.units(x) > 1 && x.amount > 0 ? 1 : C.units(x)), 0);
    return { id: t.id, name: t.name, day: t.day, tickets: { buyins: byTicket('buyin'), rebuys: byTicket('rebuy'), addons: byTicket('addon') }, entries: sum.entries, buyins: sum.buyins, rebuys: sum.rebuys, addons: sum.addons, free: !((b.contrib || 0) + (b.fee || 0)),
      doubles: live.some((x) => x.kind === 'addon' && C.units(x) > 1), pool: sum.pool, guarantee: g.mode === 'guaranteed' ? Math.floor(Number(g.guarantee) || 0) : 0,
      places: rows.map((r, i) => { const prizes = (r.prizes || []).map((x) => ({ kind: x.kind, note: x.note, value: Number(x.value) || 0 })); return { cash: cash[i], prizes: prizes.length ? prizes : r.note ? [{ kind: 'item', note: r.note, value: 0 }] : [] }; }) };
  });
  return { from, to, tournaments: list };
}

/* ---------------- lobby summary: this week (Mon–Sun) and this month ---------------- */
// Overlay = what the room really added to reach the guarantee, so it is counted for finished tournaments only; a running one
// shows how much is still missing (short) and an upcoming one only its guarantee. Test and cancelled tournaments are left out.
const dayAdd = (day, n) => new Date(Date.parse(day + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
export function summaryRanges(today) {
  const monday = dayAdd(today, -((new Date(today + 'T00:00:00Z').getUTCDay() + 6) % 7)), m = today.slice(0, 7);
  const last = new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0)).toISOString().slice(0, 10);
  return { week: { from: monday, to: dayAdd(monday, 6) }, month: { from: m + '-01', to: last } };
}
async function lobbySummary(env, now, manager) {
  const today = manilaDay(now), R = summaryRanges(today);
  const first = [R.week.from, R.month.from].sort()[0], from = first < REPORT_FROM ? REPORT_FROM : first, to = [R.week.to, R.month.to].sort()[1];
  const played = (await results(env, 'AND day>=? AND day<=?', from, to)).map(({ t, s, sum }) => {
    const m = tourneyMoney(s, sum), done = t.status === 'finished', gap = Math.max(0, done ? sum.overlayCost : sum.overlay);
    const who = [...new Set(s.entries.filter((e) => e.status !== 'void').map((e) => (e.member_id ? 'm' + e.member_id : 'g' + String(e.name || '').trim().toLowerCase())))];
    return { who, row: { id: t.id, name: t.name, day: t.day, status: t.status, guarantee: m.guarantee, players: sum.players, entries: sum.entries, buyins: sum.buyins, rebuys: sum.rebuys, addons: sum.addons,
      pool: sum.pool, overlay: done ? gap : 0, short: done ? 0 : gap, ...(manager ? { earnings: done ? m.earnings : 0 } : {}) } };
  });
  const next = (await all(env.DB.prepare("SELECT id,name,day,config FROM tourneys WHERE status='setup' AND COALESCE(json_extract(config,'$.test'),0)=0 AND day>=? AND day<=? ORDER BY day,id").bind(today, to))).map((t) => {
    const c = JSON.parse(t.config), g = c.prize || {};
    return { id: t.id, name: t.name, day: t.day, start: c.startTime || '', status: 'setup', guarantee: g.mode === 'guaranteed' ? Math.floor(Number(g.guarantee) || 0) : 0 };
  });
  const part = ({ from: a, to: b }) => {
    const inside = (d) => d >= a && d <= b, P = played.filter((x) => inside(x.row.day)), U = next.filter((x) => inside(x.day));
    const add = (k) => Math.round(P.reduce((n, x) => n + (Number(x.row[k]) || 0), 0) * 100) / 100;
    const totals = { played: P.length, finished: P.filter((x) => x.row.status === 'finished').length, uniquePlayers: new Set(P.flatMap((x) => x.who)).size,
      upcoming: U.length, upcomingGuarantee: U.reduce((n, x) => n + x.guarantee, 0) };
    for (const k of ['guarantee', 'players', 'entries', 'buyins', 'rebuys', 'addons', 'pool', 'overlay', 'short', ...(manager ? ['earnings'] : [])]) totals[k] = add(k);
    totals.overlayCount = P.filter((x) => x.row.overlay > 0).length;
    return { from: a, to: b, totals, tournaments: [...P.map((x) => x.row), ...U] };
  };
  return { today, week: part(R.week), month: part(R.month) };
}

async function route(req, env, path, now, reply, user, role) {
  const q = new URL(req.url).searchParams;
  if (path === '/tournament' && req.method === 'GET') {
    const rows = await all(env.DB.prepare("SELECT * FROM tourneys ORDER BY CASE status WHEN 'running' THEN 0 WHEN 'setup' THEN 1 ELSE 2 END, day DESC, id DESC LIMIT ?").bind(Math.min(300, Number(q.get('limit')) || 80)));
    const list = [];
    for (const t of rows) {
      const tx = await all(env.DB.prepare('SELECT kind,contrib,voided FROM tourney_tx WHERE tourney_id=?').bind(t.id));
      const live = tx.filter((x) => !x.voided);
      const active = await env.DB.prepare("SELECT COUNT(*) n FROM tourney_entries WHERE tourney_id=? AND status IN ('active','waiting')").bind(t.id).first();
      const cfg = JSON.parse(t.config);
      list.push({ id: t.id, name: t.name, day: t.day, start: cfg.startTime || '', test: !!cfg.test, status: t.status, series_id: t.series_id, entries: live.filter((x) => x.kind === 'buyin' || x.kind === 'rebuy').length, remaining: active.n,
        price: ['contrib', 'fee'].reduce((a, k) => a + (Number(cfg.buyin && cfg.buyin[k]) || 0), 0) + (Number(cfg.bounty && cfg.bounty.amount) || 0),
        pool: C.prizePool(cfg.prize || {}, live.filter((x) => x.kind !== 'payout').reduce((a, x) => a + x.contrib, 0)).pool });
    }
    return reply({ tournaments: list, series: await all(env.DB.prepare('SELECT * FROM tourney_series ORDER BY active DESC, from_day DESC, id DESC')), today: manilaDay(now) });
  }
  if (path === '/tournament/summary' && req.method === 'GET') return reply(await lobbySummary(env, now, isManager(role)));
  if (path === '/tournament/month' && req.method === 'GET') {
    if (!isManager(role)) return reply({ error: 'Only a manager can see the tournament money report.' }, 403);
    return reply(await monthReport(env, new URL(req.url).searchParams.get('m') || manilaDay(now).slice(0, 7), now));
  }
  if (path === '/tournament/payout-table' && req.method === 'GET') {
    if (!isManager(role)) return reply({ error: 'Only a manager can see the payout table.' }, 403);
    return reply(await payoutTable(env, q.get('from'), q.get('to')));
  }
  if (path === '/tournament/lb-guarantee' && req.method === 'POST') {
    if (!isManager(role)) return reply({ error: 'Only a manager can set the leaderboard guarantee.' }, 403);
    const b = await body(req), q = String(b.quarter || ''), g = Math.max(0, Math.floor(Number(b.guarantee) || 0));
    if (!/^\d{4}-Q[1-4]$/.test(q)) return reply({ error: 'Quarter like 2026-Q4.' }, 400);
    await env.DB.prepare('INSERT INTO tourney_lb(quarter,guarantee,updated_at,updated_by) VALUES(?,?,?,?) ON CONFLICT(quarter) DO UPDATE SET guarantee=excluded.guarantee,updated_at=excluded.updated_at,updated_by=excluded.updated_by').bind(q, g, now, str(user || '', 60)).run();
    return reply({ ok: true });
  }
  if (path === '/tournament/series') {
    if (req.method === 'GET') return reply({ series: await all(env.DB.prepare('SELECT * FROM tourney_series ORDER BY active DESC, from_day DESC, id DESC')) });
    if (req.method !== 'POST') return null;
    if (!isManager(role)) return reply({ error: 'Only a manager can change a series.' }, 403);
    const b = await body(req), name = str(b.name, 80);
    if (!name) return reply({ error: 'Name the series.' }, 400);
    const from = DAY.test(b.from_day || '') ? b.from_day : '', to = DAY.test(b.to_day || '') ? b.to_day : '';
    const pts = JSON.stringify(cleanPoints(b.points));
    if (b.id) await env.DB.prepare('UPDATE tourney_series SET name=?,from_day=?,to_day=?,points=?,active=? WHERE id=?').bind(name, from, to, pts, b.active === false ? 0 : 1, Number(b.id)).run();
    else await env.DB.prepare('INSERT INTO tourney_series(name,from_day,to_day,points,active,created_at,created_by) VALUES(?,?,?,?,1,?,?)').bind(name, from, to, pts, now, str(user || '', 60)).run();
    await auditStmt(env, now, user || 'staff', 'tournament.series', `${b.id ? 'Changed' : 'New'} series ${name}`).run();
    return reply({ ok: true });
  }
  if (path === '/tournament/leaderboard' && req.method === 'GET') return reply(await leaderboard(env, Number(q.get('series'))));
  if (path.startsWith('/tournament/member/') && req.method === 'GET') return reply(await memberHistory(env, decodeURIComponent(path.slice('/tournament/member/'.length))));
  if (path === '/tournament/paper' && req.method === 'POST') return reply(await paperRecord(env, now, user, role, await body(req)));
  if (path === '/tournament/create' && req.method === 'POST') {
    const b = await body(req), name = str(b.name, 80);
    if (!name) return reply({ error: 'Name the tournament.' }, 400);
    const day = DAY.test(b.day || '') ? b.day : manilaDay(now);
    let cfg = b.config;
    if (b.template) { cfg = C.templateConfig(String(b.template)); if (!cfg) return reply({ error: 'Template not found.' }, 400); }
    else if (b.copy_from) { const src = await env.DB.prepare('SELECT config FROM tourneys WHERE id=?').bind(Number(b.copy_from)).first(); if (src) cfg = { ...JSON.parse(src.config), payoutOverride: null, announcement: '', h4h: false, regClosed: false }; }
    cfg = C.cleanConfig({ ...(cfg || C.defaultConfig()), test: !!b.test });
    const clock = { idx: 0, running: false, remaining: C.itemMs(cfg.levels[0]), endsAt: null, startedAt: null };
    const r = await env.DB.prepare("INSERT INTO tourneys(series_id,name,day,status,config,clock,version,created_at,created_by,updated_at) VALUES(?,?,?,'setup',?,?,1,?,?,?) RETURNING id")
      .bind(b.series_id ? Number(b.series_id) : null, name, day, JSON.stringify(cfg), JSON.stringify(clock), now, str(user || '', 60), now).first();
    await auditStmt(env, now, user || 'staff', 'tournament.create', `New ${b.test ? 'TEST ' : ''}tournament ${name} (${day})`).run();
    return reply({ ok: true, id: r.id });
  }
  const m = /^\/tournament\/(\d+)(?:\/([a-z]+))?$/.exec(path);
  if (!m) return null;
  const id = Number(m[1]), act = m[2] || '';
  if (!act && req.method === 'GET') return reply(await fullView(env, id, now));
  if (req.method !== 'POST') return null;
  const b = await body(req);
  if (act === 'setup') {
    const res = await mutate(env, id, now, user, async (s) => {
      const stmts = [];
      if (b.config) {
        const cfg = C.cleanConfig({ ...b.config, test: !!s.cfg.test }); // test or real is fixed when the tournament is created
        // Changing the payout amounts by hand needs a supervisor; going back to the ITM template does not.
        const before = JSON.stringify(s.cfg.payoutOverride || null), after = JSON.stringify(cfg.payoutOverride || null);
        if (!cfg.payoutOverride) cfg.payoutOverrideBy = null;
        else if (before !== after) {
          const by = okApprover(await approversOf(env), b.approved_by);
          if (!by) throw err('Changing the payouts by hand needs a supervisor: choose who approved it.', 403);
          cfg.payoutOverrideBy = { name: by, at: now };
          stmts.push(auditStmt(env, now, user || 'staff', 'tournament.payouts', `${s.t.name}: payouts set by hand (${cfg.payoutOverride.map((r) => C.peso(r.amount)).join(', ')}), approved by ${by}`));
        } else cfg.payoutOverrideBy = s.cfg.payoutOverrideBy;
        const active = s.entries.filter((e) => e.status === 'active');
        for (const e of active) {
          const t = cfg.tables.find((x) => x.name === e.tbl);
          if (!t || !t.open || e.seat > t.seats) throw err(`${e.nick || e.name} sits at ${e.tbl} seat ${e.seat}: move the players before closing or removing that table.`, 409);
        }
        let clock = s.clock;
        if (clock.idx >= cfg.levels.length) clock = { ...clock, idx: cfg.levels.length - 1 };
        // Hand-for-hand stops the clock (each hand then takes time off); ending it starts the clock again.
        if (cfg.h4h !== s.cfg.h4h && clock.startedAt && s.t.status !== 'finished') {
          clock = C.clockAction(cfg.levels, clock, cfg.h4h ? 'pause' : 'start', now * 1000);
          stmts.push(event(env, id, now, user, 'clock', cfg.h4h ? `Hand-for-hand started · clock stopped · ${cfg.h4hMinutes} min off per hand` : 'Hand-for-hand ended · clock running'));
        }
        stmts.push(env.DB.prepare('UPDATE tourneys SET config=?,clock=? WHERE id=?').bind(JSON.stringify(cfg), JSON.stringify(clock), id));
        stmts.push(...seatWaiting(env, id, now, user, cfg.tables, active, s.entries));
      }
      if (b.name != null) { const n = str(b.name, 80); if (!n) throw err('Name the tournament.'); stmts.push(env.DB.prepare('UPDATE tourneys SET name=? WHERE id=?').bind(n, id)); }
      if (b.day != null) { if (!DAY.test(b.day)) throw err('Day is YYYY-MM-DD.'); stmts.push(env.DB.prepare('UPDATE tourneys SET day=? WHERE id=?').bind(b.day, id)); }
      if (b.series_id !== undefined) stmts.push(env.DB.prepare('UPDATE tourneys SET series_id=? WHERE id=?').bind(b.series_id ? Number(b.series_id) : null, id));
      if (b.log) stmts.push(event(env, id, now, user, 'setup', str(b.log, 200)));
      return { stmts };
    });
    return reply(res);
  }
  if (act === 'clock') {
    const starting = b.action === 'start' || b.action === 'countdown';
    const approvers = starting && b.approved_by ? await approversOf(env) : [];
    return reply(await mutate(env, id, now, user, async (s) => {
      if (['finished', 'cancelled'].includes(s.t.status)) throw err('This tournament is ' + s.t.status + '.');
      // Minimum players: the tournament only starts when enough have bought in (or a supervisor starts it anyway).
      let short = '';
      if (starting && s.t.status === 'setup' && s.cfg.minPlayers) {
        const n = summarize(s, now * 1000).remaining;
        if (n < s.cfg.minPlayers) {
          const by = okApprover(approvers, b.approved_by);
          if (!by) throw Object.assign(err(`Only ${n} of the minimum ${s.cfg.minPlayers} players. Wait for more players, or a supervisor starts it anyway.`, 409), { short: true });
          short = ` with ${n} players (minimum ${s.cfg.minPlayers}) · approved by ${by}`;
        }
      }
      const held = C.clockAt(s.cfg.levels, s.clock, now * 1000).hold;
      let c; try { c = C.clockAction(s.cfg.levels, s.clock, String(b.action || ''), now * 1000, b.arg); } catch (x) { throw err(x.message); }
      const stmts = [env.DB.prepare('UPDATE tourneys SET clock=? WHERE id=?').bind(JSON.stringify(c), id)];
      if (held && b.action === 'start') stmts.push(event(env, id, now, user, 'clock', `Last minute of late registration: Re-Entries / Add-ons confirmed done · clock running`));
      if (starting && s.t.status === 'setup') stmts.push(env.DB.prepare("UPDATE tourneys SET status='running' WHERE id=?").bind(id));
      if (b.action === 'countdown') stmts.push(event(env, id, now, user, 'clock', `Countdown ${C.mmss(c.preUntil - now * 1000)} · Level 1 starts at ${C.manilaHM(c.preUntil)}` + short));
      else if (b.action === 'start' && s.t.status === 'setup') stmts.push(event(env, id, now, user, 'clock', 'Clock started' + short));
      if (b.action === 'hand') stmts.push(event(env, id, now, user, 'clock', `Hand-for-hand: hand finished · −${s.cfg.h4hMinutes} min · ${C.itemLabel(s.cfg.levels, c.idx)} ${C.mmss(c.remaining)} left`));
      if (['next', 'prev', 'goto', 'restart'].includes(b.action)) stmts.push(event(env, id, now, user, 'clock', `${C.itemLabel(s.cfg.levels, c.idx)} (${C.blindsText(s.cfg.levels[c.idx])})`));
      return { stmts, result: { ok: true, clock: c } };
    }));
  }
  if (act === 'register') return reply(await register(env, id, now, user, b));
  if (act === 'void') return reply(await voidTx(env, id, now, user, b));
  if (act === 'bust') return reply(await bust(env, id, now, user, b));
  if (act === 'unbust') return reply(await unbust(env, id, now, user, b));
  if (act === 'move') return reply(await move(env, id, now, user, b));
  // Floor decides not to open a new table yet: its players go (back) on the waiting list, first in line, and the table
  // stays closed. They get the next seat at the tables in play, or the table is opened later ('opentable').
  // Change who an entry belongs to: a guest who turns out to be a member, or the wrong member tapped. All this player's
  // entries in this tournament move to the member (money records stay as they are). Supervisor approval; logged.
  if (act === 'linkmember') {
    const member = await memberOf(env, b.member_no), by = okApprover(await approversOf(env), b.approved_by);
    if (!by) throw err('Choose the supervisor who approved the change.', 403);
    return reply(await mutate(env, id, now, user, async (s) => {
      const e = s.entries.find((x) => x.id === Number(b.entry_id) && x.status !== 'void');
      if (!e) throw err('Entry not found.', 404);
      const key = (x) => (x.member_id ? 'm' + x.member_id : 'g' + String(x.name || '').trim().toLowerCase());
      const group = s.entries.filter((x) => x.status !== 'void' && key(x) === key(e));
      if (e.member_id === member.id) throw err('This entry already belongs to ' + displayName(member) + '.');
      if (s.entries.some((x) => x.status !== 'void' && x.member_id === member.id)) throw err(`${displayName(member)} #${member.member_no} already has an entry in this tournament.`, 409);
      const was = e.member_no ? `${e.nick || e.name} #${e.member_no}` : `guest ${e.name}`;
      const stmts = group.map((x) => env.DB.prepare('UPDATE tourney_entries SET member_id=?,member_no=?,name=?,nick=?,nationality=? WHERE id=?').bind(member.id, member.member_no, displayName(member), member.nickname || '', member.nationality || '', x.id));
      const text = `${was} → ${member.nickname || displayName(member)} #${member.member_no} (${group.length} entr${group.length === 1 ? 'y' : 'ies'}) · approved by ${by}`;
      stmts.push(event(env, id, now, user, 'setup', 'Player changed: ' + text), auditStmt(env, now, user || 'staff', 'tournament.linkmember', `${s.t.name}: ${text}`));
      return { stmts, result: { ok: true, entries: group.length } };
    }));
  }
  // Request approval: pay a member's prize without their card. Any staff asks; an admin / master approves from their own login.
  if (act === 'payrequest') {
    const s = await load(env, id), sum = summarize(s, now * 1000);
    const e = s.entries.find((x) => x.id === Number(b.entry_id) && x.status !== 'void');
    if (!e || !e.place) throw err('This player has no finishing place yet.');
    if (e.paid_at) throw err('Already paid.');
    if (!e.member_id) throw err('A guest is paid with the supervisor chosen on the pay form.');
    const amount = Math.floor(Number(b.amount)), method = b.method === 'chips' ? 'chips' : 'cash', reason = str(b.reason, 200);
    if (!(amount > 0)) throw err('Amount is not a number.');
    if (!reason) throw err('Write why the member card is not here.');
    const due = prizeOf(e, s.entries, sum.payouts.rows);
    if (amount !== due && !str(b.note, 200)) throw err(`The prize for this place is ${C.peso(due)}. Write why the amount is different (e.g. deal).`);
    await env.DB.batch([
      env.DB.prepare("UPDATE tourney_requests SET status='replaced' WHERE tourney_id=? AND entry_id=? AND status IN ('pending','approved')").bind(id, e.id),
      env.DB.prepare('INSERT INTO tourney_requests(tourney_id,entry_id,kind,amount,method,reason,requested_by,requested_at,status) VALUES(?,?,?,?,?,?,?,?,?)').bind(id, e.id, 'pay', amount, method, reason + (b.note ? ' · ' + str(b.note, 120) : ''), str(user || 'staff', 60), now, 'pending'),
      event(env, id, now, user, 'request', `Approval requested: pay ${e.nick || e.name} #${e.member_no} ${C.peso(amount)} ${method} without the member card · ${reason}`),
    ]);
    return reply({ ok: true });
  }
  if (act === 'decide') {
    // Admins, the master, and the supervisors named in the Cage settings (their own login) can approve.
    if (!isManager(role) && !okApprover(await approversOf(env), user)) throw err('Only a supervisor, an admin or the master can approve.', 403);
    const r = await env.DB.prepare('SELECT * FROM tourney_requests WHERE id=? AND tourney_id=?').bind(Number(b.request_id), id).first();
    if (!r) throw err('Request not found.', 404);
    if (r.status !== 'pending') throw err('This request is already ' + r.status + '.', 409);
    if (r.requested_by === user && role !== 'master') throw err('Someone else must approve your own request.', 403);
    const ok = !!b.approve, e = await env.DB.prepare('SELECT nick,name,member_no FROM tourney_entries WHERE id=?').bind(r.entry_id).first();
    await env.DB.batch([
      env.DB.prepare('UPDATE tourney_requests SET status=?,decided_by=?,decided_at=? WHERE id=? AND status=?').bind(ok ? 'approved' : 'rejected', str(user || '', 60), now, r.id, 'pending'),
      event(env, id, now, user, 'request', `${ok ? 'Approved' : 'Rejected'}: pay ${e ? (e.nick || e.name) + ' #' + e.member_no : 'entry ' + r.entry_id} ${C.peso(r.amount)} ${r.method} without the member card (asked by ${r.requested_by})`),
      auditStmt(env, now, user || 'staff', 'tournament.payapproval', `${ok ? 'Approved' : 'Rejected'} request #${r.id}: ${C.peso(r.amount)} ${r.method} to ${e ? e.member_no : r.entry_id} without card · ${r.reason}`),
    ]);
    return reply({ ok: true });
  }
  if (act === 'holdtable') {
    return reply(await mutate(env, id, now, user, async (s) => {
      if (['finished', 'cancelled'].includes(s.t.status)) throw err('This tournament is ' + s.t.status + '.');
      const name = str(b.table, 12), t = s.cfg.tables.find((x) => x.name === name && x.open);
      if (!t) throw err('That table is not open.');
      if (!s.entries.some((e) => e.status === 'active' && e.tbl !== name)) throw err('Players must keep playing at another table.');
      const on = s.entries.filter((e) => e.status === 'active' && e.tbl === name);
      if (on.length > 3) throw err(`${name} already has ${on.length} players: split or balance instead.`);
      const stmts = on.map((e) => env.DB.prepare("UPDATE tourney_entries SET status='waiting',tbl='',seat=0 WHERE id=? AND status='active'").bind(e.id));
      // The other empty tables close too, so nobody starts a new table until the floor opens one.
      const used = new Set(s.entries.filter((e) => e.status === 'active' && e.tbl !== name).map((e) => e.tbl));
      stmts.push(env.DB.prepare('UPDATE tourneys SET config=? WHERE id=?').bind(JSON.stringify({ ...s.cfg, tables: s.cfg.tables.map((x) => (x.name === name || !used.has(x.name) ? { ...x, open: false } : x)) }), id));
      stmts.push(event(env, id, now, user, 'setup', `${name} not opened yet${on.length ? ' · ' + on.map((e) => e.nick || e.name).join(', ') + ' wait (waiting list)' : ''}`));
      return { stmts, result: { ok: true, waiting: on.length } };
    }));
  }
  // Floor decision during play: a table plays 10-handed (Seat 10 opens) or goes back to 9 seats (Seat 10 must be empty).
  // pull: the lone player who just started the next table moves to this table's Seat 10 instead of a split.
  if (act === 'tableseats') {
    return reply(await mutate(env, id, now, user, async (s) => {
      if (['finished', 'cancelled'].includes(s.t.status)) throw err('This tournament is ' + s.t.status + '.');
      const name = str(b.table, 12), seats = Number(b.seats) === 10 ? 10 : 9, t = s.cfg.tables.find((x) => x.name === name);
      if (!t) throw err('No table ' + name + '.');
      if (!t.open) throw err(name + ' is not open.');
      if (t.seats === seats) throw err(`${name} already has ${seats} seats.`);
      const act_ = s.entries.filter((e) => e.status === 'active');
      if (act_.some((e) => e.tbl === name && e.seat > seats)) throw err(`Someone is still in Seat 10 at ${name}: move them first.`);
      const tables = s.cfg.tables.map((x) => (x.name === name ? { ...x, seats } : x));
      const stmts = [env.DB.prepare('UPDATE tourneys SET config=? WHERE id=?').bind(JSON.stringify({ ...s.cfg, tables }), id), event(env, id, now, user, 'setup', `${name} ${seats === 10 ? 'plays 10-handed (Seat 10 open)' : 'back to 9 seats'}`)];
      let moved = null;
      if (seats === 10 && b.pull) {
        const p = act_.find((e) => e.id === Number(b.pull));
        if (!p || p.tbl === name) throw err('That player cannot move to Seat 10.');
        if (act_.some((e) => e.tbl === name && e.seat === 10)) throw err('Seat 10 is taken.');
        stmts.push(env.DB.prepare("UPDATE tourney_entries SET tbl=?,seat=10 WHERE id=? AND status='active'").bind(name, p.id));
        stmts.push(event(env, id, now, user, 'move', `${p.nick || p.name}${p.member_no ? ' #' + p.member_no : ''} · ${p.tbl} seat ${p.seat} → ${name} seat 10 (10-handed)`));
        moved = { ...p, tbl: name, seat: 10 };
      }
      if (seats === 10) stmts.push(...seatWaiting(env, id, now, user, tables, act_.map((e) => (moved && e.id === moved.id ? moved : e)), s.entries));
      return { stmts, result: { ok: true } };
    }));
  }
  // Open a closed table (e.g. the one held above): the waiting list sits down there.
  if (act === 'opentable') {
    return reply(await mutate(env, id, now, user, async (s) => {
      if (['finished', 'cancelled'].includes(s.t.status)) throw err('This tournament is ' + s.t.status + '.');
      const name = str(b.table, 12), t = s.cfg.tables.find((x) => x.name === name);
      if (!t) throw err('No table ' + name + '.');
      if (t.open) throw err(name + ' is already open.');
      const tables = s.cfg.tables.map((x) => (x.name === name ? { ...x, open: true } : x));
      const stmts = [env.DB.prepare('UPDATE tourneys SET config=? WHERE id=?').bind(JSON.stringify({ ...s.cfg, tables }), id), event(env, id, now, user, 'setup', `${name} opened`)];
      stmts.push(...seatWaiting(env, id, now, user, tables, s.entries.filter((e) => e.status === 'active'), s.entries));
      return { stmts, result: { ok: true } };
    }));
  }
  if (act === 'pay') return reply(await pay(env, id, now, user, b, role));
  if (act === 'paybounty') return reply(await payBounty(env, id, now, user, b, role));
  if (act === 'places') return reply(await places(env, id, now, user, b, role));
  if (act === 'finish') return reply(await finish(env, id, now, user, b));
  if (act === 'reopen') {
    return reply(await mutate(env, id, now, user, async (s) => {
      if (s.t.status !== 'finished') throw err('Not finished.');
      const stmts = [env.DB.prepare("UPDATE tourneys SET status='running',finished_at=NULL,overlay_cage='' WHERE id=?").bind(id), ...String(s.t.overlay_cage || '').split(',').filter(Boolean).flatMap((cid) => cageVoidStmts(env, now, user, cid, 'Tournament reopened'))];
      stmts.push(event(env, id, now, user, 'setup', 'Tournament reopened'));
      return { stmts };
    }));
  }
  // Not enough players: before the clock starts a supervisor cancels the tournament and every buy-in is refunded
  // (each money record and its cage record are cancelled; tickets go back to the players).
  if (act === 'refundall') {
    const by = okApprover(await approversOf(env), b.approved_by), reason = str(b.reason, 200);
    if (!by) throw err('Choose the supervisor who approved cancelling the tournament.', 403);
    if (!reason) throw err('Write the reason (e.g. not enough players).');
    let refunds = [];
    await mutate(env, id, now, user, async (s) => {
      if (s.t.status !== 'setup' || s.clock.startedAt) throw err('The tournament has started: it cannot be cancelled with refunds. Finish it instead.');
      const live = s.tx.filter((x) => !x.voided);
      if (live.some((x) => x.kind === 'payout' || x.kind === 'bounty')) throw err('Prizes were paid: cancel them first.');
      const ents = new Map(s.entries.map((e) => [e.id, e]));
      refunds = live.map((x) => { const e = ents.get(x.entry_id) || {}; return { who: e.nick || e.name || 'Guest', member_no: e.member_no || '', kind: x.kind, method: x.method, amount: x.amount, ticket_value: x.ticket_value }; });
      const stmts = [];
      for (const x of live) stmts.push(env.DB.prepare('UPDATE tourney_tx SET voided=1,void_reason=? WHERE id=?').bind('Tournament cancelled: ' + reason, x.id), ...cageVoidStmts(env, now, user, x.cage_id, `Tournament ${s.t.name} cancelled (${reason}) · refunded · approved by ${by}`),
        ...(x.method === 'ticket' ? unuseStmts(env, x.id) : []));
      stmts.push(env.DB.prepare("UPDATE tourney_entries SET status='void' WHERE tourney_id=? AND status IN ('active','waiting')").bind(id));
      stmts.push(env.DB.prepare("UPDATE tourneys SET status='cancelled' WHERE id=?").bind(id));
      const total = live.reduce((a, x) => a + x.amount, 0);
      stmts.push(event(env, id, now, user, 'setup', `Tournament cancelled · ${reason} · ${live.length} refund${live.length === 1 ? '' : 's'} (${C.peso(total)}) · approved by ${by}`));
      stmts.push(auditStmt(env, now, user || 'staff', 'tournament.cancel', `${s.t.name} cancelled with refunds: ${live.length} records, ${C.peso(total)} · ${reason} · approved by ${by}`));
      return { stmts };
    });
    return reply({ ok: true, refunds });
  }
  if (act === 'cancel' || act === 'delete') {
    return reply(await mutate(env, id, now, user, async (s) => {
      if (s.tx.some((x) => !x.voided)) throw err('Cancel every buy-in / prize first: money is recorded for this tournament.');
      if (act === 'delete') {
        if (!isManager(role)) throw err('Only a manager can delete a tournament.', 403);
        return { stmts: [env.DB.prepare('DELETE FROM tourney_events WHERE tourney_id=?').bind(id), env.DB.prepare('DELETE FROM tourney_tx WHERE tourney_id=?').bind(id), env.DB.prepare('DELETE FROM tourney_entries WHERE tourney_id=?').bind(id), env.DB.prepare('DELETE FROM tourneys WHERE id=?').bind(id), auditStmt(env, now, user || 'staff', 'tournament.delete', 'Deleted tournament ' + s.t.name)] };
      }
      return { stmts: [env.DB.prepare("UPDATE tourneys SET status='cancelled' WHERE id=?").bind(id), event(env, id, now, user, 'setup', 'Tournament cancelled')] };
    }));
  }
  return null;
}
