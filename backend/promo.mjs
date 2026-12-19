// Cash-game point promotions (e.g. Christmas Cash Game Rewards).
// Points are not stored: they are worked out from PPM play sessions every time, so a late PPM link or a
// session edit is picked up at once. Only redemptions and manual adjustments are stored (promo_ledger).
// A redemption also writes a reward (Tournament Tickets, Merchandise, …) to the member's own Rewards record.
// Options are tickets (handed in later at a tournament: "used") or items such as a jacket (handed over at once, optional stock).
import { str, dayStart, localDate, displayName, normNo, liveSeats } from './members.mjs';
import { dayOpenFromRuns, runsAround } from './operation.mjs';
import { cageSupervisor } from './cardauth.mjs';
import { newSerials, insertTicket, isSerialClash, cageDay, DEFAULT_DAYS, normSerial } from './tickets.mjs';

const DAY = 86400;
const all = async (stmt) => (await stmt.all()).results || [];
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s + 'T00:00:00Z'));
const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * DAY * 1000).toISOString().slice(0, 10);
const bad = (reply, error, status = 400) => reply({ error }, status);
const REWARD_TYPES = ['tournament_ticket', 'merchandise', 'promo_chip', 'promo_cash', 'fnb', 'other'];

// '25 / 50', '25/50', '25-50' -> '25/50'
export const normBlinds = (s) => String(s || '').replace(/\s+/g, '').replace(/-/g, '/');
// Points are kept in hundredths (2.5 points = 250) so sums never drift.
export const pts = (c) => Math.round(c) / 100;

export function cleanCampaign(b) {
  const name = str(b.name, 120), from = str(b.from_day, 10), to = str(b.to_day, 10);
  if (!name) throw new Error('Name is required.');
  if (!isDate(from) || !isDate(to) || from > to) throw new Error('Give a start and end date.');
  const rules = (Array.isArray(b.rules) ? b.rules : []).map((r) => ({
    blinds: str(r && r.blinds, 20), min_buy_in: Number(r && r.min_buy_in), rate: Number(r && r.rate)
  })).filter((r) => r.blinds);
  if (!rules.length) throw new Error('Add at least one qualifying game.');
  for (const r of rules) {
    if (!/^\d+\/\d+$/.test(normBlinds(r.blinds))) throw new Error(`Blinds "${r.blinds}" should look like 25 / 50.`);
    if (!Number.isSafeInteger(r.min_buy_in) || r.min_buy_in < 0) throw new Error('Minimum buy-in must be a whole number of pesos.');
    if (!(r.rate > 0) || r.rate > 1000 || Math.round(r.rate * 100) !== r.rate * 100) throw new Error('Points per hour: up to 2 decimals (e.g. 2.5).');
  }
  if (new Set(rules.map((r) => normBlinds(r.blinds))).size !== rules.length) throw new Error('Each blind level only once.');
  const options = (Array.isArray(b.options) ? b.options : []).map((o, i) => {
    const kind = o && o.kind === 'item' ? 'item' : 'ticket';
    const stock = o && o.stock !== '' && o.stock != null ? Number(o.stock) : null;
    return { key: str(o && o.key, 20) || 'opt' + (i + 1), name: str(o && o.name, 80), points: Number(o && o.points), value: Number(o && o.value), kind,
      reward_type: REWARD_TYPES.includes(o && o.reward_type) ? o.reward_type : kind === 'item' ? 'merchandise' : 'tournament_ticket', stock };
  }).filter((o) => o.name);
  if (!options.length) throw new Error('Add at least one redemption option.');
  for (const o of options) {
    if (!(o.points > 0) || Math.round(o.points * 100) !== o.points * 100) throw new Error(`Points for "${o.name}" must be above 0.`);
    if (!Number.isSafeInteger(o.value) || o.value < 0) throw new Error(`Value for "${o.name}" must be a whole number of pesos.`);
    if (o.stock !== null && (!Number.isSafeInteger(o.stock) || o.stock < 0)) throw new Error(`Stock for "${o.name}": a whole number, or empty for no limit.`);
  }
  if (new Set(options.map((o) => o.key)).size !== options.length) throw new Error('Two options have the same key.');
  return { name, from_day: from, to_day: to, rules, options, rounding: b.rounding === 'minute' ? 'minute' : 'hour', active: b.active === false || b.active === 0 ? 0 : 1, note: str(b.note, 1000) };
}

const parseCampaign = (row) => row && ({ id: row.id, name: row.name, from_day: row.from_day, to_day: row.to_day, rules: JSON.parse(row.rules || '[]'), options: JSON.parse(row.options || '[]').map((o) => ({ kind: 'ticket', stock: null, ...o })),
  rounding: row.rounding, active: !!row.active, note: row.note, updated_at: row.updated_at, updated_by: row.updated_by });
const windowOf = (c) => ({ start: dayStart(c.from_day), end: dayStart(c.to_day) + DAY }); // until 11:59 PM of the last day

// ---------- pure: sessions -> points ----------
// sessions: { member_id, start_at, end_at, active_seconds, first_buy_in, fb_source, blinds, day, ... }
// Each sitting counts only if the chips first brought to the table (the cage buy-in that seated the player) reach the
// level's minimum; add-ons later do not count. A table move keeps the first buy-in of the sitting it came from.
// One line per member, business day and blind level; with rounding 'hour' only full hours of the counted time score.
export function earnLines(sessions, campaign) {
  const rule = new Map(campaign.rules.map((r) => [normBlinds(r.blinds), r]));
  const { start: P0, end: P1 } = windowOf(campaign);
  const lines = new Map();
  for (const s of sessions) {
    const r = rule.get(normBlinds(s.blinds));
    if (!r || s.end_at <= P0 || s.start_at >= P1) continue;
    const span = Math.max(1, s.end_at - s.start_at), overlap = Math.min(s.end_at, P1) - Math.max(s.start_at, P0);
    const secs = Math.round((Number(s.active_seconds) || 0) * Math.min(1, Math.max(0, overlap) / span)); // cut at the promotion's edges
    const k = `${s.member_id}|${s.day}|${normBlinds(s.blinds)}`;
    if (!lines.has(k)) lines.set(k, { member_id: s.member_id, day: s.day, blinds: r.blinds, rate: r.rate, min_buy_in: r.min_buy_in, secs: 0, counted_secs: 0, sessions: 0, first_buy_ins: [], short: [] });
    const l = lines.get(k);
    const fb = Number.isSafeInteger(s.first_buy_in) ? s.first_buy_in : null;
    const ok = fb !== null && fb >= r.min_buy_in;
    s.counted = ok;
    s.reason = ok ? '' : fb === null ? 'No buy-in recorded' : `First buy-in ₱${fb.toLocaleString('en-US')} is under ₱${r.min_buy_in.toLocaleString('en-US')}`;
    l.secs += secs; l.sessions++;
    if (ok) l.counted_secs += secs;
    if (fb !== null && !l.first_buy_ins.includes(fb)) l.first_buy_ins.push(fb);
    if (!ok && !l.short.includes(s.reason)) l.short.push(s.reason);
  }
  for (const l of lines.values()) {
    l.qualified = l.counted_secs > 0;
    l.reason = l.short.join('; ');
    l.buy_in = l.first_buy_ins.length ? Math.max(...l.first_buy_ins) : 0;
    const hours = campaign.rounding === 'hour' ? Math.floor(l.counted_secs / 3600) : l.counted_secs / 3600;
    l.points_c = Math.floor(hours * Math.round(l.rate * 100) + 1e-9);
  }
  return [...lines.values()].sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : a.blinds.localeCompare(b.blinds)));
}

// First buy-in of each sitting: the cage buy-in (ppm_waiting) that seated the player at that table and seat; a table move
// takes it from the sitting the player came from; a sitting seated by hand in PPM falls back to the seat's buy-in.
export function firstBuyIns(sessions, seatings) {
  const byMember = new Map();
  for (const w of seatings) { if (!byMember.has(w.member_id)) byMember.set(w.member_id, []); byMember.get(w.member_id).push(w); }
  const sorted = [...sessions].sort((a, b) => a.start_at - b.start_at);
  const last = new Map();
  for (const s of sorted) {
    const w = (byMember.get(s.member_id) || []).find((x) => x.table_name === s.table_name && Number(x.seat) === Number(s.seat) && Math.abs(x.seated_at - s.start_at) <= 120);
    const prev = last.get(s.member_id);
    if (w) { s.first_buy_in = w.amount; s.fb_source = 'cage'; }
    else if (s.transfer_note && prev && s.start_at - prev.end_at <= 1800) { s.first_buy_in = prev.first_buy_in; s.fb_source = 'moved'; }
    else { s.first_buy_in = Number.isSafeInteger(s.buy_in) ? s.buy_in : null; s.fb_source = 'seat'; }
    if (s.member_id) last.set(s.member_id, s);
  }
  return sessions;
}

// Business day of a start time: the day opens at 12:00 or when the first table opens that morning, so a night game stays on its day.
async function dayFinder(env, from, to) {
  const runs = await runsAround(env, addDays(from, -1), addDays(to, 1));
  const opens = new Map();
  const openOf = (d) => { if (!opens.has(d)) opens.set(d, dayOpenFromRuns(d, runs)); return opens.get(d); };
  return (t) => { const d = localDate(t); return t < openOf(d) ? addDays(d, -1) : d; };
}

async function loadSessions(env, c, memberId = null) {
  const { start, end } = windowOf(c);
  const levels = c.rules.map((r) => normBlinds(r.blinds));
  const rows = await all(env.DB.prepare(`SELECT id,member_id,member_ref,table_name,seat,blinds,game_type,start_at,end_at,active_seconds,buy_in,transfer_note FROM play_sessions
    WHERE start_at<? AND end_at>? ${memberId ? 'AND member_id=?' : ''} ORDER BY start_at`).bind(...[end, start, ...(memberId ? [memberId] : [])]));
  const dayOf = await dayFinder(env, c.from_day, c.to_day);
  // Load every session of those members in the window (any level), so a table move can find where it came from.
  const seatings = await all(env.DB.prepare(`SELECT member_id,amount,seated_at,table_name,seat FROM ppm_waiting WHERE status='seated' AND seated_at>=? AND seated_at<? ${memberId ? 'AND member_id=?' : ''}`)
    .bind(...[start - DAY, end, ...(memberId ? [memberId] : [])]));
  firstBuyIns(rows, seatings);
  return rows.filter((r) => levels.includes(normBlinds(r.blinds))).map((r) => ({ ...r, day: dayOf(r.start_at) }));
}

async function ledgerFor(env, campaignId, memberId = null) {
  return all(env.DB.prepare(`SELECT l.*, m.member_no, m.nickname, m.surname, m.middle_name, m.family_name, (SELECT serial||'|'||status FROM tickets WHERE promo_ledger_id=l.id) tk FROM promo_ledger l JOIN members m ON m.id=l.member_id
    WHERE l.campaign_id=? ${memberId ? 'AND l.member_id=?' : ''} ORDER BY l.id DESC`).bind(...[campaignId, ...(memberId ? [memberId] : [])]));
}
const ledgerOut = (l) => ({ id: l.id, kind: l.kind, points: pts(l.points_c), option_key: l.option_key, option_name: l.option_name, value: l.value, reward_id: l.reward_id, note: l.note,
  created_by: l.created_by, approved_by: l.approved_by, created_at: l.created_at, voided: !!l.voided, void_reason: l.void_reason, voided_by: l.voided_by,
  used_at: l.used_at, used_by: l.used_by, used_note: l.used_note, member_no: l.member_no, name: displayName(l), nickname: l.nickname,
  ticket_serial: l.tk ? l.tk.split('|')[0] : '', ticket_status: l.tk ? l.tk.split('|')[1] : '' });

function summarize(lines, ledger, campaign) {
  const earned_c = lines.reduce((a, l) => a + l.points_c, 0);
  const live = ledger.filter((l) => !l.voided);
  const redeemed_c = -live.filter((l) => l.kind === 'redeem').reduce((a, l) => a + l.points_c, 0);
  const adjust_c = live.filter((l) => l.kind === 'adjust').reduce((a, l) => a + l.points_c, 0);
  const available_c = earned_c + adjust_c - redeemed_c;
  const hours = {};
  for (const l of lines) if (l.counted_secs) hours[l.blinds] = (hours[l.blinds] || 0) + (campaign.rounding === 'hour' ? Math.floor(l.counted_secs / 3600) * 3600 : l.counted_secs);
  const cheapest = Math.min(...campaign.options.map((o) => o.points));
  return { earned: pts(earned_c), redeemed: pts(redeemed_c), adjusted: pts(adjust_c), available: pts(available_c), available_c, hours, can_redeem: available_c >= Math.round(cheapest * 100),
    tickets: live.filter((l) => l.kind === 'redeem').length, ticket_value: live.filter((l) => l.kind === 'redeem').reduce((a, l) => a + l.value, 0) };
}

// How many of each option are given (not voided), so a limited item shows what is left.
async function givenCounts(env, campaignId) {
  const rows = await all(env.DB.prepare("SELECT option_key, COUNT(*) n FROM promo_ledger WHERE campaign_id=? AND kind='redeem' AND voided=0 GROUP BY option_key").bind(campaignId));
  return new Map(rows.map((r) => [r.option_key, r.n]));
}
const withStock = (c, given) => ({ ...c, options: c.options.map((o) => ({ ...o, given: given.get(o.key) || 0, left: o.stock == null ? null : Math.max(0, o.stock - (given.get(o.key) || 0)) })) });

async function supervisors(env) {
  const row = await env.DB.prepare("SELECT data FROM cage_docs WHERE coll='settings' AND deleted=0 LIMIT 1").first();
  try { const d = row && JSON.parse(row.data); if (d && Array.isArray(d.supervisors) && d.supervisors.length) return d.supervisors.map(String); } catch {}
  return ['Joy', 'Geraldine', 'Cey', 'Phoebe', 'Wilmer'];
}

async function memberByNo(env, no) {
  const n = normNo(no);
  return env.DB.prepare('SELECT * FROM members WHERE member_no=? COLLATE NOCASE').bind(n).first()
    || env.DB.prepare('SELECT m.* FROM member_number_history h JOIN members m ON m.id=h.member_id WHERE h.old_no=? COLLATE NOCASE').bind(n).first();
}

// Players still sitting at a qualifying table: shown as "playing now", counted once they leave and PPM records the session.
async function liveAtLevels(env, c, memberId) {
  const row = await env.DB.prepare('SELECT data FROM ppm WHERE id=1').first();
  if (!row) return [];
  const levels = new Set(c.rules.map((r) => normBlinds(r.blinds)));
  const live = (await liveSeats(env)).filter((x) => x.member_id === memberId && levels.has(normBlinds(x.blinds)));
  if (!live.length) return [];
  const seatings = await all(env.DB.prepare("SELECT member_id,amount,seated_at,table_name,seat FROM ppm_waiting WHERE status='seated' AND member_id=? ORDER BY seated_at DESC LIMIT 20").bind(memberId));
  return live.map((x) => {
    const r = c.rules.find((q) => normBlinds(q.blinds) === normBlinds(x.blinds));
    const w = seatings.find((q) => q.table_name === x.table && Number(q.seat) === Number(x.seat) && Math.abs(q.seated_at - x.started) <= 120);
    const fb = w ? w.amount : x.buy_in, ok = Number.isSafeInteger(fb) && fb >= r.min_buy_in;
    const hrs = c.rounding === 'hour' ? Math.floor(x.active_seconds / 3600) : x.active_seconds / 3600;
    return { table: x.table, seat: x.seat, blinds: r.blinds, secs: x.active_seconds, buy_in: x.buy_in, first_buy_in: fb ?? null, qualifies: ok,
      est_points: ok ? pts(Math.floor(hrs * Math.round(r.rate * 100))) : 0 };
  });
}

export const isPromoPath = (path) => path === '/promo-points' || path.startsWith('/promo-points/');

// Redeem one option for a member: points off (only if nobody changed this member's points at the same moment), the reward
// into their Rewards and, for a ticket, a numbered ticket. o: { who, approver, note, forTourneyId, forName, validTo, attach }.
// attach: an existing Rewards ticket given for these points (the points are taken now; no new reward or ticket; the promotion
// window is not checked, it is a correction). Throws { status, message }.
export async function redeemOne(env, now, c, m, optionKey, o) {
  const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };
  const audit = (action, memberId, detail) => env.DB.prepare('INSERT INTO audit_log(at,actor,action,member_id,detail) VALUES(?,?,?,?,?)').bind(now, o.who, action, memberId, str(detail, 500));
  if (m.status !== 'active') fail(`This member is ${m.status}.`);
  const opt = c.options.find((x) => x.key === optionKey);
  if (!opt) fail('Choose what to redeem.');
  if (!o.attach) {
    if (!c.active) fail('This promotion is switched off.');
    const { start, end } = windowOf(c);
    if (now < start) fail('The promotion has not started yet.');
    if (now >= end) fail(`Redemptions closed at 11:59 PM on ${c.to_day}.`);
    if (opt.stock != null && ((await givenCounts(env, c.id)).get(opt.key) || 0) >= opt.stock) fail(`${opt.name}: none left in stock.`, 409);
  }
  const lines = earnLines(await loadSessions(env, c, m.id), c);
  const ledger = await ledgerFor(env, c.id, m.id);
  const s = summarize(lines, ledger, c);
  const cost = Math.round(opt.points * 100);
  if (s.available_c < cost) fail(`Not enough points: ${m.nickname || displayName(m)} has ${s.available} available, ${opt.name} needs ${opt.points}.`, 409);
  const ledgerSum = ledger.filter((l) => !l.voided).reduce((a, l) => a + l.points_c, 0);
  const value = o.attach ? o.attach.value : opt.value;
  const row = await env.DB.prepare(`INSERT INTO promo_ledger(campaign_id,member_id,kind,points_c,option_key,option_name,value,note,created_by,approved_by,created_at)
    SELECT ?,?,'redeem',?,?,?,?,?,?,?,? WHERE (SELECT COALESCE(SUM(points_c),0) FROM promo_ledger WHERE campaign_id=? AND member_id=? AND voided=0)=? RETURNING id`)
    .bind(c.id, m.id, -cost, opt.key, opt.name, value, str(o.note || (o.attach ? 'Ticket ' + o.attach.serial + ' (given in Rewards)' : ''), 200), o.who, o.approver, now, c.id, m.id, ledgerSum).first();
  if (!row) fail('Points changed at the same time. Look the member up again.', 409);
  const detail = `${c.name}: ${opt.name}${o.note ? ' · ' + str(o.note, 100) : ''} (${opt.points} pts)`;
  if (o.attach) {
    const t = o.attach;
    try {
      await env.DB.batch([
        env.DB.prepare("UPDATE promo_ledger SET reward_id=?,used_at=?,used_by=?,used_note=? WHERE id=?").bind(t.reward_id, t.used_at || null, t.used_at ? t.used_by : '', t.used_at ? `Ticket ${t.serial} · ${str(t.used_kind, 60)}` : '', row.id),
        env.DB.prepare("UPDATE tickets SET reason='promo',promo_ledger_id=?,source=? WHERE id=? AND promo_ledger_id IS NULL").bind(row.id, str(`${c.name}: ${opt.name}`, 160), t.id),
        audit('promo.redeem', m.id, `${detail} · points taken for ticket ${t.serial} given in Rewards · approved by ${o.approver}`),
        audit('ticket.promo', m.id, `${t.serial} linked to ${c.name}: ${opt.name} · ${opt.points} pts taken · approved by ${o.approver}`),
      ]);
    } catch (e) { await env.DB.prepare('DELETE FROM promo_ledger WHERE id=?').bind(row.id).run(); throw e; }
    return { id: row.id, available: pts(s.available_c - cost), ticket: { serial: t.serial, value: t.value, valid_to: t.valid_to } };
  }
  let ticket = null;
  try {
    const gh = await env.DB.prepare('SELECT group_id FROM member_group_history WHERE member_id=? AND effective_from<=? ORDER BY effective_from DESC, id DESC LIMIT 1').bind(m.id, now).first();
    const rw = await env.DB.prepare('INSERT INTO rewards(member_id,group_id,type,detail,amount,given_at,recorded_by,approved_by,approved_at,created_at) VALUES(?,?,?,?,?,?,?,?,?,?) RETURNING id')
      .bind(m.id, gh ? gh.group_id : m.group_id, opt.reward_type, detail, opt.value, now, o.who, o.approver, now, now).first();
    // A ticket gets a serial number to write on the paper ticket (Cage → Tickets tracks it until it is used or expires).
    const isTicket = opt.kind !== 'item' && opt.reward_type === 'tournament_ticket' && opt.value > 0;
    for (let attempt = 0; ; attempt++) {
      const sn = isTicket ? (await newSerials(env, now, 1))[0] : null;
      if (sn) ticket = { serial: sn.serial, value: opt.value, valid_to: o.validTo || str(opt.valid_to, 10) || addDays(cageDay(now), Number(opt.ticket_days) || DEFAULT_DAYS), only_for: o.forTourneyId ? '' : str(opt.ticket_for, 80), for_tourney: o.forName || '' };
      try {
        await env.DB.batch([
          opt.kind === 'item' ? env.DB.prepare("UPDATE promo_ledger SET reward_id=?,used_at=?,used_by=?,used_note=? WHERE id=?").bind(rw.id, now, o.who, ('Handed over ' + str(o.note, 100)).trim(), row.id)
            : env.DB.prepare('UPDATE promo_ledger SET reward_id=? WHERE id=?').bind(rw.id, row.id),
          ...(sn ? [insertTicket(env, now, sn, { value: opt.value, valid_to: ticket.valid_to, only_for: ticket.only_for, for_tourney_id: o.forTourneyId || null, reason: 'promo', source: `${c.name}: ${opt.name}`, member_id: m.id, note: str(o.note, 100),
            issued_by: o.who, approved_by: o.approver, reward_id: rw.id, promo_ledger_id: row.id })] : []),
          ...(sn ? [env.DB.prepare('UPDATE rewards SET detail=? WHERE id=?').bind(str(`${detail} · ticket ${sn.serial}${o.forName ? ' for ' + o.forName : ''}`, 180), rw.id)] : []),
          audit('promo.redeem', m.id, `${detail} · ₱${opt.value} · approved by ${o.approver}${sn ? ' · ticket ' + sn.serial : ''}`),
          audit('reward.add', m.id, `${opt.reward_type} ₱${opt.value} ${detail} · approved by ${o.approver}`),
          ...(sn ? [audit('ticket.issue', m.id, `${sn.serial} · ₱${opt.value} each · Promotion points · ${c.name}: ${opt.name} · approved by ${o.approver}`)] : [])
        ]);
        break;
      } catch (e) { if (sn && isSerialClash(e) && attempt < 2) continue; await env.DB.prepare('DELETE FROM rewards WHERE id=?').bind(rw.id).run(); throw e; }
    }
  } catch (e) { await env.DB.prepare('DELETE FROM promo_ledger WHERE id=?').bind(row.id).run(); throw e; }
  return { id: row.id, available: pts(s.available_c - cost), ticket };
}
export const promoCampaign = async (env, id) => parseCampaign(await env.DB.prepare('SELECT * FROM promo_campaigns WHERE id=?').bind(Number(id)).first());

export async function handlePromo(req, env, path, now, reply, user, role) {
  const parts = path.split('/').filter(Boolean); // ['promo-points', ...]
  const method = req.method;
  const manager = role === 'admin' || role === 'master', master = role === 'master';
  const who = str(user || 'staff', 60);
  const body = async () => { try { return await req.json(); } catch { return {}; } };
  const audit = (action, memberId, detail) => env.DB.prepare('INSERT INTO audit_log(at,actor,action,member_id,detail) VALUES(?,?,?,?,?)').bind(now, who, action, memberId, str(detail, 500));
  const campaign = async (id) => parseCampaign(await env.DB.prepare('SELECT * FROM promo_campaigns WHERE id=?').bind(Number(id)).first());

  // List of promotions + who can approve at the counter.
  if (parts.length === 1 && method === 'GET') {
    const rows = (await all(env.DB.prepare('SELECT * FROM promo_campaigns ORDER BY active DESC, to_day DESC, id DESC'))).map(parseCampaign);
    return reply({ campaigns: rows, supervisors: await supervisors(env), today: localDate(now) });
  }
  if (parts.length === 1 && method === 'POST') {
    if (!manager) return bad(reply, 'Only a manager can set up a promotion.', 403);
    let c; try { c = cleanCampaign(await body()); } catch (e) { return bad(reply, e.message); }
    const row = await env.DB.prepare('INSERT INTO promo_campaigns(name,from_day,to_day,rules,options,rounding,active,note,created_at,created_by,updated_at,updated_by) VALUES(?,?,?,?,?,?,?,?,?,?,?,?) RETURNING id')
      .bind(c.name, c.from_day, c.to_day, JSON.stringify(c.rules), JSON.stringify(c.options), c.rounding, c.active, c.note, now, who, now, who).first();
    await audit('promo.create', null, `Point promotion "${c.name}" ${c.from_day} – ${c.to_day}`).run();
    return reply({ ok: true, id: row.id });
  }
  const c = parts[1] && /^\d+$/.test(parts[1]) ? await campaign(parts[1]) : null;

  if (c && parts.length === 2 && method === 'PUT') {
    if (!manager) return bad(reply, 'Only a manager can change a promotion.', 403);
    let n; try { n = cleanCampaign(await body()); } catch (e) { return bad(reply, e.message); }
    await env.DB.batch([
      env.DB.prepare('UPDATE promo_campaigns SET name=?,from_day=?,to_day=?,rules=?,options=?,rounding=?,active=?,note=?,updated_at=?,updated_by=? WHERE id=?')
        .bind(n.name, n.from_day, n.to_day, JSON.stringify(n.rules), JSON.stringify(n.options), n.rounding, n.active, n.note, now, who, c.id),
      audit('promo.update', null, `Point promotion "${n.name}" changed: ${n.from_day} – ${n.to_day}; ${n.rules.map((r) => `${r.blinds} min ₱${r.min_buy_in} ${r.rate} pt/h`).join(', ')}; ${n.options.map((o) => `${o.points} pts → ${o.name} ₱${o.value}`).join(', ')}${n.active ? '' : ' (off)'}`)
    ]);
    return reply({ ok: true });
  }

  // Standings: everyone who earned points, who is ready to redeem, and names PPM could not match.
  if (c && parts[2] === 'board' && method === 'GET') {
    const sessions = await loadSessions(env, c);
    const lines = earnLines(sessions.filter((s) => s.member_id), c);
    const ledger = await ledgerFor(env, c.id);
    const ids = [...new Set([...lines.map((l) => l.member_id), ...ledger.map((l) => l.member_id)])];
    const members = new Map();
    for (let i = 0; i < ids.length; i += 90) {
      const part = ids.slice(i, i + 90);
      (await all(env.DB.prepare(`SELECT m.*, g.name group_name FROM members m LEFT JOIN member_groups g ON g.id=m.group_id WHERE m.id IN (${part.map(() => '?').join(',')})`).bind(...part))).forEach((m) => members.set(m.id, m));
    }
    const players = ids.map((id) => {
      const m = members.get(id) || {};
      const s = summarize(lines.filter((l) => l.member_id === id), ledger.filter((l) => l.member_id === id), c);
      const short = lines.filter((l) => l.member_id === id && l.short.length).length;
      return { member_no: m.member_no, name: displayName(m), nickname: m.nickname, nationality: m.nationality, group_name: m.group_name, ...s, not_counted: short,
        last_day: lines.filter((l) => l.member_id === id).map((l) => l.day).sort().pop() || null };
    }).sort((a, b) => b.available - a.available || b.earned - a.earned);
    const unmatched = sessions.filter((s) => !s.member_id);
    const log = ledger.map(ledgerOut);
    const redeemed = log.filter((l) => l.kind === 'redeem' && !l.voided);
    const byOption = c.options.map((o) => ({ key: o.key, name: o.name, count: redeemed.filter((l) => l.option_key === o.key).length, value: redeemed.filter((l) => l.option_key === o.key).reduce((a, l) => a + l.value, 0) }));
    return reply({ campaign: withStock(c, await givenCounts(env, c.id)), players, log, by_option: byOption,
      unmatched: { sessions: unmatched.length, hours: Math.round(unmatched.reduce((a, s) => a + (s.active_seconds || 0), 0) / 360) / 10, names: [...new Set(unmatched.map((s) => s.member_ref))].slice(0, 30) },
      open: now >= windowOf(c).start && now < windowOf(c).end && c.active });
  }

  // One member: day-by-day breakdown, balance, history, and anything still being played.
  if (c && parts[2] === 'member' && parts[3] && method === 'GET') {
    const m = await memberByNo(env, decodeURIComponent(parts[3]));
    if (!m) return bad(reply, 'Member not found.', 404);
    const sessions = await loadSessions(env, c, m.id);
    const lines = earnLines(sessions, c);
    const ledger = await ledgerFor(env, c.id, m.id);
    return reply({ campaign: withStock(c, await givenCounts(env, c.id)), member: { member_no: m.member_no, name: displayName(m), nickname: m.nickname, nationality: m.nationality, status: m.status },
      ...summarize(lines, ledger, c), lines: lines.map(({ member_id, ...l }) => ({ ...l, points: pts(l.points_c) })),
      sessions: sessions.map((s) => ({ id: s.id, day: s.day, table: s.table_name, seat: s.seat, blinds: s.blinds, start_at: s.start_at, end_at: s.end_at, secs: s.active_seconds, buy_in: s.buy_in, first_buy_in: s.first_buy_in ?? null, fb_source: s.fb_source, counted: !!s.counted, reason: s.reason || '', moved: !!s.transfer_note })),
      log: ledger.map(ledgerOut), playing: await liveAtLevels(env, c, m.id), open: now >= windowOf(c).start && now < windowOf(c).end && c.active });
  }

  // Redeem: points off, ticket into the member's Rewards. Staff can do it with a supervisor's OK.
  if (c && parts[2] === 'member' && parts[4] === 'redeem' && method === 'POST') {
    const b = await body();
    const m = await memberByNo(env, decodeURIComponent(parts[3]));
    if (!m) return bad(reply, 'Member not found.', 404);
    const approver = await cageSupervisor(env, b.approved_by);
    if (!approver) return bad(reply, 'Choose the supervisor who approved.', 403);
    try { return reply({ ok: true, ...(await redeemOne(env, now, c, m, str(b.option, 20), { who, approver, note: str(b.note, 200) })) }); }
    catch (e) { if (e.status) return bad(reply, e.message, e.status); throw e; }
  }

  // A ticket given in Rewards for promotion points, without taking the points: take them now and link the ticket to the
  // promotion (no second ticket, no second reward). Manager, or staff with a supervisor's OK.
  if (c && parts[2] === 'member' && parts[4] === 'attach' && method === 'POST') {
    const b = await body();
    const m = await memberByNo(env, decodeURIComponent(parts[3]));
    if (!m) return bad(reply, 'Member not found.', 404);
    const approver = manager && !b.approved_by ? who : await cageSupervisor(env, b.approved_by);
    if (!approver) return bad(reply, 'Choose the supervisor who approved.', 403);
    const serial = normSerial(b.serial);
    const t = serial ? await env.DB.prepare('SELECT * FROM tickets WHERE serial=?').bind(serial).first() : null;
    if (!t) return bad(reply, 'Ticket not found.', 404);
    if (t.member_id !== m.id) return bad(reply, `Ticket ${t.serial} was not given to this member.`);
    if (!['compensation', 'marketing', 'leaderboard', 'other'].includes(t.reason) || !t.reward_id || t.promo_ledger_id) return bad(reply, `Ticket ${t.serial} is not a Rewards ticket that can be linked to a promotion.`, 409);
    if (t.status === 'void') return bad(reply, `Ticket ${t.serial} was cancelled.`, 409);
    try { return reply({ ok: true, ...(await redeemOne(env, now, c, m, str(b.option, 20), { who, approver, note: str(b.note, 200), attach: t })) }); }
    catch (e) { if (e.status) return bad(reply, e.message, e.status); throw e; }
  }

  // Manager: add or take off points by hand (a game PPM missed, a correction). Always with a reason.
  if (c && parts[2] === 'member' && parts[4] === 'adjust' && method === 'POST') {
    if (!manager) return bad(reply, 'Only a manager can adjust points.', 403);
    const b = await body();
    const m = await memberByNo(env, decodeURIComponent(parts[3]));
    if (!m) return bad(reply, 'Member not found.', 404);
    const p = Number(b.points), reason = str(b.reason, 200);
    if (!p || Math.abs(p) > 1000 || Math.round(p * 100) !== p * 100) return bad(reply, 'Points: a number like 2.5 or -1 (up to 2 decimals).');
    if (!reason) return bad(reply, 'Write why.');
    await env.DB.batch([
      env.DB.prepare("INSERT INTO promo_ledger(campaign_id,member_id,kind,points_c,note,created_by,approved_by,created_at) VALUES(?,?,'adjust',?,?,?,?,?)").bind(c.id, m.id, Math.round(p * 100), reason, who, who, now),
      audit('promo.adjust', m.id, `${c.name}: ${p > 0 ? '+' : ''}${p} pts · ${reason}`)
    ]);
    return reply({ ok: true });
  }

  // Ledger across promotions: every redemption and adjustment in a date range (Cage → Redeem → Ledger).
  if (parts[1] === 'ledger' && parts.length === 2 && method === 'GET') {
    const u = new URL(req.url), from = str(u.searchParams.get('from'), 10), to = str(u.searchParams.get('to'), 10), cid = Number(u.searchParams.get('campaign')) || 0;
    if (!isDate(from) || !isDate(to) || from > to) return bad(reply, 'Give from and to dates.');
    const rows = await all(env.DB.prepare(`SELECT l.*, m.member_no, m.nickname, m.surname, m.middle_name, m.family_name, (SELECT serial||'|'||status FROM tickets WHERE promo_ledger_id=l.id) tk, pc.name campaign_name, pc.options campaign_options FROM promo_ledger l
      JOIN members m ON m.id=l.member_id JOIN promo_campaigns pc ON pc.id=l.campaign_id WHERE l.created_at>=? AND l.created_at<? ${cid ? 'AND l.campaign_id=?' : ''} ORDER BY l.id DESC LIMIT 2000`)
      .bind(...[dayStart(from), dayStart(to) + DAY, ...(cid ? [cid] : [])]));
    const out = rows.map((l) => { const o = JSON.parse(l.campaign_options || '[]').find((x) => x.key === l.option_key); return { ...ledgerOut(l), campaign_id: l.campaign_id, campaign_name: l.campaign_name, option_kind: o && o.kind === 'item' ? 'item' : 'ticket' }; });
    const live = out.filter((l) => l.kind === 'redeem' && !l.voided), items = new Map();
    for (const l of live) { const k = l.campaign_name + '|' + l.option_name; const x = items.get(k) || { campaign_name: l.campaign_name, option_name: l.option_name, kind: l.option_kind, count: 0, value: 0, points: 0, unused: 0 }; x.count++; x.value += l.value; x.points -= l.points; if (!l.used_at) x.unused++; items.set(k, x); }
    return reply({ from, to, rows: out, items: [...items.values()], totals: { count: live.length, value: live.reduce((a, l) => a + l.value, 0), points: -live.reduce((a, l) => a + l.points, 0) } });
  }

  // Ticket handed in at a tournament: mark it used so it cannot be used twice.
  if (parts[1] === 'ledger' && /^\d+$/.test(parts[2] || '') && parts[3] === 'used' && method === 'POST') {
    const b = await body();
    const l = await env.DB.prepare('SELECT * FROM promo_ledger WHERE id=?').bind(Number(parts[2])).first();
    if (!l || l.kind !== 'redeem') return bad(reply, 'Ticket not found.', 404);
    if (l.voided) return bad(reply, 'This ticket was voided.');
    const tk = await env.DB.prepare('SELECT serial FROM tickets WHERE promo_ledger_id=?').bind(l.id).first();
    if (tk) return bad(reply, `This ticket has serial ${tk.serial}: it is marked used when the cage enters that number at the tournament buy-in.`, 409);
    const undo = b.undo === true;
    if (undo && !manager) return bad(reply, 'Only a manager can undo "used".', 403);
    if (!undo && l.used_at) return bad(reply, `Already used ${localDate(l.used_at)} (${l.used_by}).`, 409);
    await env.DB.batch([
      env.DB.prepare('UPDATE promo_ledger SET used_at=?,used_by=?,used_note=? WHERE id=?').bind(undo ? null : now, undo ? '' : who, undo ? '' : str(b.note, 120), l.id),
      audit('promo.ticket', l.member_id, `${l.option_name} #${l.id} ${undo ? 'marked not used' : 'used' + (str(b.note, 120) ? ' · ' + str(b.note, 120) : '')}`)
    ]);
    return reply({ ok: true });
  }

  // Master: void a redemption or adjustment. The points come back and the reward is voided too.
  if (parts[1] === 'ledger' && /^\d+$/.test(parts[2] || '') && parts[3] === 'void' && method === 'POST') {
    if (!master) return bad(reply, 'Only the master can void.', 403);
    const b = await body(), reason = str(b.reason, 200);
    if (!reason) return bad(reply, 'Write why.');
    const l = await env.DB.prepare('SELECT * FROM promo_ledger WHERE id=?').bind(Number(parts[2])).first();
    if (!l) return bad(reply, 'Not found.', 404);
    if (l.voided) return bad(reply, 'Already voided.');
    const stmts = [env.DB.prepare('UPDATE promo_ledger SET voided=1,void_reason=?,voided_by=?,voided_at=? WHERE id=?').bind(reason, who, now, l.id),
      audit('promo.void', l.member_id, `${l.kind === 'redeem' ? l.option_name : 'adjustment ' + pts(l.points_c) + ' pts'} voided · ${reason}`)];
    if (l.reward_id) stmts.push(env.DB.prepare('UPDATE rewards SET voided=1,void_reason=? WHERE id=?').bind('Promo redemption voided: ' + reason, l.reward_id));
    const tk = await env.DB.prepare('SELECT serial,status FROM tickets WHERE promo_ledger_id=?').bind(l.id).first();
    if (tk && tk.status === 'used') return bad(reply, `Ticket ${tk.serial} was already used at a tournament. Cancel that buy-in first.`, 409);
    if (tk && tk.status !== 'void') stmts.push(env.DB.prepare("UPDATE tickets SET status='void',voided_at=?,voided_by=?,void_reason=? WHERE promo_ledger_id=?").bind(now, who, 'Promo redemption voided: ' + reason, l.id),
      audit('ticket.void', l.member_id, `${tk.serial} cancelled with the promotion redemption: ${reason}`));
    await env.DB.batch(stmts);
    return reply({ ok: true });
  }
  return null;
}
