import { managerApproval, cageSupervisor } from './cardauth.mjs';
import { issueFreeTickets, ticketFields, TICKET_REASONS_FREE } from './tickets.mjs';
import { redeemOne, promoCampaign } from './promo.mjs';
import { businessDay, runsAround, dayOpenFromRuns } from './operation.mjs';
// Everest member system — staff API (phase 1).
// Members, player groups, group history, PPM play time and rewards.
// All routes here run after the staff session check in worker.mjs, except /register.

const TZ_OFFSET = 8 * 3600; // Philippines, UTC+8. PPM writes local wall-clock times.
const DAY = 86400;
// Types that can be given now. free_chip and transportation are old types kept only for past records.
const REWARD_TYPES = ['promo_cash', 'promo_chip', 'rakeback', 'hotel', 'fnb', 'transport_air', 'transport_grab', 'tournament_ticket', 'merchandise', 'other'];
// The cage's own record of a reward it paid: cash = Operation out from the cash float, chips = from the chip float.
function cagePay(env, now, { id, type, sub = '', amount, detail, pay, approver, m, cageDay, user }) {
  const label = REWARD_LABEL[type] + (sub ? ' · ' + sub : ''), nick = m.nickname || displayName(m), cash = pay === 'cash';
  const data = { type: cash ? 'op_out' : 'comp_chips', date: cageDay, time: new Date((now + 8 * 3600) * 1000).toISOString().slice(11, 16), createdAt: new Date(now * 1000).toISOString(), voided: false,
    player: null, medium: cash ? 'cash' : 'chips', method: null, amount, cat: 'Player comps · ' + label, note: detail, approver: approver || null, rewardId: id, compPaid: pay, memberNo: m.member_no,
    legs: cash ? [{ a: 'cf', m: 'cash', v: -amount }] : [{ a: 'chip', m: 'chips', v: -amount }], pl: { cat: 'Player comps · ' + label, v: -amount },
    summary: `Comp · ${label} · ${nick} #${m.member_no} · ${detail} (from Rewards${cash ? ', cash from the cash float' : ', chips from the chip float'})`, by: user };
  return [env.DB.prepare('UPDATE cage_meta SET rev=rev+1 WHERE id=1'),
    env.DB.prepare("INSERT INTO cage_docs(coll,id,data,deleted,version,rev,updated,updated_by) VALUES('entries',?,?,0,1,(SELECT rev FROM cage_meta WHERE id=1),?,?)").bind('rw-' + id, JSON.stringify(data), now, user)];
}
const CAGE_ONLY = 'Record this reward at the Cage (Rewards), with the supervisor who approved it.';
const REWARD_LABEL = { free_chip: 'Free Chip', promo_cash: 'Promotion-Cash', promo_chip: 'Promotion-Chip', rakeback: 'Rakeback', hotel: 'Hotel Stay', fnb: 'Food and Beverage', transportation: 'Transportation', transport_air: 'Transportation-Air', transport_grab: 'Transportation-Grab', tournament_ticket: 'Tournament Tickets', merchandise: 'Merchandise', other: 'Other' };
const STATUSES = ['active', 'suspended', 'banned'];
const PROFILE_FIELDS = ['surname', 'middle_name', 'family_name', 'nickname', 'nationality', 'birthday', 'passport_id',
  'email', 'phone', 'whatsapp', 'telegram', 'line', 'referral_id', 'language'];
const LIMITS = { surname: 80, middle_name: 80, family_name: 80, nickname: 60, nationality: 60, birthday: 10, passport_id: 40,
  email: 120, phone: 40, whatsapp: 40, telegram: 60, line: 60, referral_id: 60, language: 20 };

// ---------- small helpers ----------
export const str = (v, max = 200) => (typeof v === 'string' || typeof v === 'number') ? String(v).trim().slice(0, max) : '';
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s + 'T00:00:00Z'));
// 'YYYY-MM-DD' (Manila) -> unix seconds at local midnight
export const dayStart = (s) => Math.floor(Date.parse(s + 'T00:00:00Z') / 1000) - TZ_OFFSET;
// unix seconds -> 'YYYY-MM-DD' in Manila
export const localDate = (t) => new Date((t + TZ_OFFSET) * 1000).toISOString().slice(0, 10);
// PPM 'YYYY-MM-DD HH:MM:SS' (Manila wall clock) -> unix seconds
export function ppmTime(text) {
  if (typeof text !== 'string' || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(text)) return null;
  const ms = Date.parse(text.replace(' ', 'T') + 'Z');
  return Number.isNaN(ms) ? null : Math.floor(ms / 1000) - TZ_OFFSET;
}
const likeEscape = (s) => s.replace(/[\\%_]/g, (c) => '\\' + c);
const chunks = (arr, n) => { const out = []; for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n)); return out; };
const marks = (n) => Array(n).fill('?').join(',');
const all = async (stmt) => (await stmt.all()).results || [];
// A photo is a data URL of a small image; the console resizes to 320×320 JPEG (~30 KB) before sending.
export const PHOTO_MAX = 600000;
export const validPhoto = (d) => typeof d === 'string' && d.length <= PHOTO_MAX && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/.test(d);
function ageOn(birthday, now) {
  if (!isDate(birthday)) return null;
  const [y, m, d] = birthday.split('-').map(Number);
  const today = new Date((now + TZ_OFFSET) * 1000);
  let age = today.getUTCFullYear() - y;
  if (today.getUTCMonth() + 1 < m || (today.getUTCMonth() + 1 === m && today.getUTCDate() < d)) age--;
  return age;
}
// When two or more members share a nickname, show the nationality after it: "Wei (Taiwan)".
export async function dupNicknames(env) {
  const rows = await all(env.DB.prepare("SELECT lower(trim(nickname)) n FROM members WHERE trim(nickname)<>'' GROUP BY lower(trim(nickname)) HAVING COUNT(*)>1"));
  return new Set(rows.map((r) => r.n));
}
export function nickLabel(m, dups) {
  const nick = (m.nickname || '').trim();
  if (!nick || !dups || !dups.has(nick.toLowerCase())) return nick;
  return `${nick} (${m.nationality || m.member_no})`;
}
export function displayName(m) {
  return [m.surname, m.middle_name, m.family_name].filter(Boolean).join(' ') || m.nickname || m.member_no;
}
// Added at the table in PPM with just nickname, nationality and group: the rest of the profile is still to fill in.
const isIncomplete = (m) => m.source === 'ppm' && !m.surname && !m.family_name;
function publicMember(m, groups, dups) {
  const g = m.group_id ? groups.get(m.group_id) : null;
  return {
    member_no: m.member_no, name: displayName(m), surname: m.surname, middle_name: m.middle_name, family_name: m.family_name,
    nickname: m.nickname, nationality: m.nationality, birthday: m.birthday,
    passport_last4: m.passport_id ? m.passport_id.slice(-4) : '',
    email: m.email, phone: m.phone, whatsapp: m.whatsapp, telegram: m.telegram, line: m.line,
    referral_id: m.referral_id, language: m.language, status: m.status, staff_notes: m.staff_notes,
    group_id: m.group_id, group_name: g ? g.name : null, group_owner: g ? g.owner : null, group_label: g ? g.label || null : null,
    source: m.source, incomplete: isIncomplete(m), created_at: m.created_at, updated_at: m.updated_at, has_photo: !!m.has_photo, nick_label: nickLabel(m, dups)
  };
}
const audit = (env, now, actor, action, memberId, detail) =>
  env.DB.prepare('INSERT INTO audit_log(at,actor,action,member_id,detail) VALUES(?,?,?,?,?)')
    .bind(now, str(actor, 60), action, memberId ?? null, str(detail, 500));

async function loadGroups(env) {
  const rows = await all(env.DB.prepare('SELECT g.id,g.name,g.kind,g.owner,g.sort,g.active,l.label FROM member_groups g LEFT JOIN group_labels l ON l.group_id=g.id ORDER BY g.sort,g.name'));
  return new Map(rows.map((g) => [g.id, g]));
}
// Staff type just the six digits: 444444 or ev444444 → EV-444444. Anything else (e.g. VIP-007) is kept as typed.
export function normNo(v) {
  const s = str(v, 60).toUpperCase();
  // "666666", "EV-666666", or PPM's "Nickname (666666)".
  const m = /^(?:EV-?)?(\d{1,6})$/.exec(s) || /\((?:EV-?)?(\d{6})\)$/.exec(s);
  return m ? 'EV-' + m[1].padStart(6, '0') : s;
}
async function memberByNo(env, no) {
  return env.DB.prepare('SELECT * FROM members WHERE member_no=? COLLATE NOCASE').bind(normNo(no)).first();
}
async function memberByOldNo(env, no) {
  return env.DB.prepare('SELECT m.* FROM member_number_history h JOIN members m ON m.id=h.member_id WHERE h.old_no=? COLLATE NOCASE').bind(normNo(no)).first();
}
// EV numbers already used by a member or retired by a renumber; new members get the smallest free one.
async function usedNumbers(env) {
  const rows = await all(env.DB.prepare("SELECT CAST(SUBSTR(member_no,4) AS INTEGER) n FROM members WHERE member_no GLOB 'EV-[0-9]*' UNION SELECT CAST(SUBSTR(old_no,4) AS INTEGER) FROM member_number_history WHERE old_no GLOB 'EV-[0-9]*'"));
  return new Set(rows.map((r) => r.n));
}
function smallestFree(used) { let n = 1; while (used.has(n)) n++; return n; }
async function nextMemberNumber(env) { return smallestFree(await usedNumbers(env)); }
const formatNo = (n) => 'EV-' + String(n).padStart(6, '0');

// Group in force for a member at a given time, from history rows sorted by effective_from.
// Before a member's first assignment, play counts for that first group (the player was already that host's guest).
// Later changes only move hours from the change onward.
function groupAtFrom(history, memberId, t) {
  let g, first;
  for (const h of history) {
    if (h.member_id !== memberId) continue;
    if (first === undefined) first = h.group_id;
    if (h.effective_from <= t) g = h.group_id;
  }
  return g !== undefined ? g : (first !== undefined ? first : null);
}
async function groupAt(env, memberId, t) {
  const history = await all(env.DB.prepare('SELECT member_id,group_id,effective_from FROM member_group_history WHERE member_id=? ORDER BY effective_from, id').bind(memberId));
  return groupAtFrom(history, memberId, t);
}

// Match names typed in PPM to members: member number (or six digits), an old number, then a nickname used by only one member.
export async function matchRefs(env, list) {
  const refs = [...new Set(list.flatMap((r) => [r.toLowerCase(), normNo(r).toLowerCase()]))];
  const byNo = new Map(), byNick = new Map();
  for (const part of chunks(refs, 45)) {
    const rows = await all(env.DB.prepare(`SELECT id,member_no,nickname FROM members WHERE member_no IN (${marks(part.length)}) UNION SELECT id,member_no,nickname FROM members WHERE nickname COLLATE NOCASE IN (${marks(part.length)})`).bind(...part, ...part));
    for (const r of rows) {
      byNo.set(r.member_no.toLowerCase(), r.id);
      if (r.nickname) { const k = r.nickname.toLowerCase(); byNick.set(k, byNick.has(k) && byNick.get(k) !== r.id ? -1 : r.id); }
    }
  }
  for (const part of chunks(refs, 90)) {
    const rows = await all(env.DB.prepare(`SELECT old_no,member_id FROM member_number_history WHERE lower(old_no) IN (${marks(part.length)})`).bind(...part));
    for (const r of rows) if (!byNo.has(r.old_no.toLowerCase())) byNo.set(r.old_no.toLowerCase(), r.member_id);
  }
  return (ref) => { const k = ref.toLowerCase(), n6 = normNo(ref).toLowerCase(); if (byNo.has(k)) return byNo.get(k); if (byNo.has(n6)) return byNo.get(n6); const n = byNick.get(k); return n && n > 0 ? n : null; };
}
const seatKey = (tableName, seatId, ref, start) => [tableName, seatId, ref, start].join('|').slice(0, 200);
async function seatLinks(env, keys) {
  const map = new Map();
  for (const part of chunks([...new Set(keys)], 90)) {
    if (!part.length) continue;
    (await all(env.DB.prepare(`SELECT seat_key,member_id FROM ppm_seat_links WHERE seat_key IN (${marks(part.length)})`).bind(...part))).forEach((r) => map.set(r.seat_key, r.member_id));
  }
  return map;
}

// Players sitting in PPM right now, with the member each one counts for (by typed number/nickname or a seat link).
export async function liveSeats(env) {
  const ppmRow = await env.DB.prepare('SELECT data FROM ppm WHERE id=1').first();
  const live = [];
  for (const t of ppmRow ? JSON.parse(ppmRow.data) : []) {
    for (const seat of t.seats || []) {
      const ref = str(seat.memberId, 60);
      if (!ref || seat.status === 'idle' || !seat.sessionStart) continue;
      let active = Math.max(0, Number(seat.activeSeconds) || 0);
      if (seat.status === 'seated' && seat.lastActiveStart) active += Math.max(0, (Date.now() - seat.lastActiveStart) / 1000);
      live.push({ table: t.name || 'T' + t.id, seat: seat.id, ref, status: seat.status, started: ppmTime(seat.sessionStart), active_seconds: Math.round(active), rest_seconds: Math.round(Math.max(0, Number(seat.restSeconds) || 0) + (seat.status === 'rest' && seat.lastRestStart ? Math.max(0, (Date.now() - seat.lastRestStart) / 1000) : 0)),
        buy_in: Number.isSafeInteger(seat.buyInAmount) ? seat.buyInAmount : null, game_type: str(t.gameType, 10), blinds: str(t.blinds, 20), key: seatKey(t.name || t.id, seat.id, ref, seat.sessionStart) });
    }
  }
  const matched = await matchRefs(env, live.map((x) => x.ref));
  const links = await seatLinks(env, live.map((x) => x.key));
  for (const x of live) { x.auto_member = matched(x.ref); x.link_member = links.get(x.key) || null; x.member_id = x.link_member || x.auto_member; } // a staff link overrides the automatic match
  return live;
}
// Live seats with the member each one counts for (for Live Operation).
export async function liveSeatPlayers(env) {
  const live = await liveSeats(env);
  const ids = [...new Set(live.map((x) => x.member_id).filter(Boolean))];
  const byId = new Map();
  for (const part of chunks(ids, 90)) {
    if (!part.length) continue;
    const rows = await all(env.DB.prepare(`SELECT m.*, g.name group_name, EXISTS(SELECT 1 FROM member_photos p WHERE p.member_id=m.id) has_photo FROM members m LEFT JOIN member_groups g ON g.id=m.group_id WHERE m.id IN (${marks(part.length)})`).bind(...part));
    for (const m of rows) byId.set(m.id, { member_no: m.member_no, name: displayName(m), nickname: m.nickname, nationality: m.nationality, group_name: m.group_name, has_photo: !!m.has_photo, status: m.status });
  }
  return live.map(({ key, auto_member, link_member, member_id, ...x }) => ({ ...x, member: member_id ? byId.get(member_id) || null : null }));
}
// Does the name typed in PPM look like this member? Used to ask "are you sure?" before linking.
function nameFits(ref, m) {
  if (normNo(ref) === m.member_no) return true;
  const r = ref.toLowerCase().replace(/\s+/g, ' ').trim();
  const names = [m.nickname, m.surname, m.family_name, m.middle_name, displayName(m), [m.family_name, m.surname].filter(Boolean).join(' '), m.member_no]
    .filter(Boolean).map((v) => v.toLowerCase().replace(/\s+/g, ' ').trim());
  return names.some((n) => n === r || (r.length >= 3 && (n.split(' ').includes(r) || r.split(' ').includes(n))));
}

// ---------- PPM -> play_sessions ----------
// Called after every successful PPM save. Only sessions not seen before are written, so it is cheap and repeatable.
export async function ingestPpm(env, tables, now = Math.floor(Date.now() / 1000)) {
  const found = [];
  for (const t of tables || []) {
    for (const s of Array.isArray(t.sessions) ? t.sessions : []) {
      const ref = str(s && s.memberId, 60);
      const start = ppmTime(s && s.startTime), end = ppmTime(s && s.endTime);
      if (!ref || start === null || end === null) continue;
      const key = [t.name || t.id, s.seatId, ref, s.startTime, s.endTime].join('|').slice(0, 200);
      found.push({ key, ref, start, end, s, t });
    }
  }
  if (!found.length) return { inserted: 0 };
  const seen = new Set();
  for (const part of chunks(found.map((f) => f.key), 45)) {
    const rows = await all(env.DB.prepare(`SELECT session_key FROM play_sessions WHERE session_key IN (${marks(part.length)}) UNION SELECT session_key FROM deleted_sessions WHERE session_key IN (${marks(part.length)})`).bind(...part, ...part));
    rows.forEach((r) => seen.add(r.session_key));
  }
  const fresh = [];
  for (const f of found) { if (!seen.has(f.key)) { seen.add(f.key); fresh.push(f); } }
  fresh.splice(400);
  if (!fresh.length) return { inserted: 0 };

  const matched = await matchRefs(env, fresh.map((f) => f.ref));
  const linked = await seatLinks(env, fresh.map((f) => seatKey(f.t.name || f.t.id, f.s.seatId, f.ref, f.s.startTime)));
  const memberOf = (ref, f) => (f && linked.get(seatKey(f.t.name || f.t.id, f.s.seatId, f.ref, f.s.startTime))) || matched(ref);
  const ids = [...new Set(fresh.map((f) => memberOf(f.ref, f)).filter(Boolean))];
  let history = [];
  for (const part of chunks(ids, 90)) {
    history = history.concat(await all(env.DB.prepare(`SELECT member_id,group_id,effective_from FROM member_group_history WHERE member_id IN (${marks(part.length)}) ORDER BY effective_from, id`).bind(...part)));
  }
  history.sort((a, b) => a.effective_from - b.effective_from);

  const stmts = fresh.map((f) => {
    const memberId = memberOf(f.ref, f);
    const groupId = memberId ? groupAtFrom(history, memberId, f.start) : null; // group at seat-in time
    const active = Math.max(0, Math.floor(Number(f.s.activeSeconds) || 0));
    const rest = Math.max(0, Math.floor(Number(f.s.restSeconds) || 0));
    const buyIn = Number.isSafeInteger(f.s.buyInAmount) && f.s.buyInAmount >= 0 ? f.s.buyInAmount : null;
    return env.DB.prepare(`INSERT OR IGNORE INTO play_sessions(session_key,member_id,member_ref,group_id,play_date,table_name,seat,game_type,blinds,start_at,end_at,active_seconds,rest_seconds,buy_in,transfer_note,created_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).bind(f.key, memberId, f.ref, groupId, localDate(f.start), str(f.t.name, 10), Number(f.s.seatId) || 0,
      str(f.t.gameType, 10), str(f.t.blinds, 20), f.start, f.end, active, rest, buyIn, f.s.transferNote ? str(f.s.transferNote, 120) : null, now);
  });
  if (linked.size) stmts.push(env.DB.prepare('DELETE FROM ppm_seat_links WHERE created_at<?').bind(now - 3 * DAY));
  // Cash-out typed at Leave in PPM.
  for (const f of fresh) {
    const co = f.s.cashOutAmount;
    if (Number.isSafeInteger(co) && co >= 0) stmts.push(env.DB.prepare("INSERT OR IGNORE INTO session_results(session_id,cash_out,busted,entered_by,updated_at) SELECT id,?,?,'PPM',? FROM play_sessions WHERE session_key=?").bind(co, f.s.busted ? 1 : 0, now, f.key));
  }
  for (const part of chunks(stmts, 50)) await env.DB.batch(part);
  // Tell PPM where each new session went, so staff see it was recorded at Leave.
  const nos = new Map();
  for (const part of chunks(ids, 90)) (await all(env.DB.prepare(`SELECT id,member_no FROM members WHERE id IN (${marks(part.length)})`).bind(...part))).forEach((m) => nos.set(m.id, m.member_no));
  return { inserted: fresh.length, sessions: fresh.slice(0, 20).map((f) => ({ ref: f.ref, table: str(f.t.name, 10), seat: Number(f.s.seatId) || 0, member_no: nos.get(memberOf(f.ref, f)) || null })) };
}

// ---------- request handling ----------
async function readJson(req, max = 200000) {
  const text = await req.text();
  if (text.length > max) { const e = new Error('Too large'); e.status = 413; throw e; }
  return text ? JSON.parse(text) : {};
}
const bad = (reply, msg, status = 400) => reply({ error: msg }, status);
// A date range in BUSINESS days: a game that runs past midnight stays on the day it started (as in Operation and the report).
const plusDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * DAY * 1000).toISOString().slice(0, 10);
async function range(env, url, now) {
  const qTo = url.searchParams.get('to'), qFrom = url.searchParams.get('from');
  const to = qTo && isDate(qTo) ? qTo : (await businessDay(env, now)).day;
  const from = qFrom && isDate(qFrom) && qFrom <= to ? qFrom : plusDays(to, -29);
  const runs = await runsAround(env, from, plusDays(to, 1));
  const starts = []; for (let d = from; d <= plusDays(to, 1); d = plusDays(d, 1)) starts.push([d, dayOpenFromRuns(d, runs)]);
  const start = starts[0][1], end = starts[starts.length - 1][1];
  // Business day of a moment inside the range.
  const dayOf = (t) => { let day = null; for (const [d, s0] of starts) { if (t >= s0) day = d; else break; } return day; };
  return { start, end, from, to, dayOf };
}

export const isMemberApi = (path) => /^\/(members|groups|rewards|sessions|change-requests)(\/|$)/.test(path) || path === '/ppm/sync';

// Public self-registration (replaces the Google Sheet form). Rate limited per IP.
export async function handleRegister(req, env, now, reply, ipHash) {
  const attempt = await env.DB.prepare('INSERT INTO register_attempts(ip,started,count) VALUES(?,?,1) ON CONFLICT(ip) DO UPDATE SET count=CASE WHEN started<? THEN 1 ELSE count+1 END,started=CASE WHEN started<? THEN ? ELSE started END RETURNING count')
    .bind(ipHash, now, now - 3600, now - 3600, now).first();
  if (attempt.count > 5) return bad(reply, 'Too many registrations. Try again later.', 429);
  const b = await readJson(req, 5000);
  if (!b.agreedTerms || !b.agreedAge || !b.agreedPolicy) return bad(reply, 'Please accept the terms.');
  const m = {
    surname: str(b.surname, 80), middle_name: str(b.middleName, 80), family_name: str(b.familyName, 80), nickname: str(b.nickName, 60),
    nationality: str(b.nationality, 60), birthday: str(b.birthday, 10), passport_id: str(b.passportId, 40), email: str(b.email, 120),
    phone: str(b.phone, 40), whatsapp: str(b.whatsapp, 40), telegram: str(b.telegram, 60), line: str(b.line, 60),
    referral_id: str(b.referralId, 60), language: str(b.language, 20)
  };
  if (!m.surname && !m.family_name) return bad(reply, 'Name is required.');
  const age = ageOn(m.birthday, now);
  if (age === null) return bad(reply, 'Birthday is required.');
  if (age < 21) return bad(reply, 'Members must be 21 or older.');
  const created = await createMember(env, now, m, null, 'register-form', 'register-form');
  return reply({ ok: true, member_no: created.member_no });
}

// One line describing a requested change to a game session (shown to the master and kept in the log).
function describeSessionChange(action, row, p) {
  const t = (x) => new Date((x + TZ_OFFSET) * 1000).toISOString().slice(0, 16).replace('T', ' ');
  const what = `"${row.member_ref}" ${row.table_name} S${row.seat} ${t(row.start_at)}–${t(row.end_at).slice(11)}`;
  if (action === 'move') return `Move ${what} → ${normNo(p.member_no || '')}`;
  if (action === 'unlink') return `Unlink ${what} (back to Unmatched PPM)`;
  if (action === 'delete') return `Delete ${what}`;
  const ch = [];
  if (p.start_at != null && Number(p.start_at) !== row.start_at) ch.push(`start ${t(row.start_at).slice(11)} → ${t(Number(p.start_at)).slice(11)}`);
  if (p.end_at != null && Number(p.end_at) !== row.end_at) ch.push(`end ${t(row.end_at).slice(11)} → ${t(Number(p.end_at)).slice(11)}`);
  if (p.active_seconds != null && Number(p.active_seconds) !== row.active_seconds) ch.push(`playing ${Math.round(row.active_seconds / 60)}m → ${Math.round(Number(p.active_seconds) / 60)}m`);
  if (p.rest_seconds != null && Number(p.rest_seconds) !== row.rest_seconds) ch.push(`rest ${Math.round(row.rest_seconds / 60)}m → ${Math.round(Number(p.rest_seconds) / 60)}m`);
  if ('buy_in' in p && (p.buy_in ?? null) !== (row.buy_in ?? null)) ch.push(`buy-in ${row.buy_in ?? '—'} → ${p.buy_in ?? '—'}`);
  const cash = p.busted ? 0 : (p.cash_out === '' ? null : p.cash_out ?? null);
  if ('cash_out' in p && (cash !== (row.cash_out ?? null) || !!p.busted !== !!row.busted)) ch.push(`cash-out ${row.cash_out ?? '—'}${row.busted ? ' busted' : ''} → ${cash ?? '—'}${p.busted ? ' busted' : ''}`);
  return `Edit ${what}: ${ch.join(' · ') || 'no change'}`;
}

// Keep a member's place on the waiting list when their number changes.
// The cage keeps its own player records (cage_docs), tied to a member by number. After a merge or a new number they must
// follow, or the cage money shows as a second person ("never seated in PPM"). Same rules as the cage's own Merge 合併:
// every record of the old player goes to the kept one, balances are added; amounts, days and legs are not changed.
async function cageFollow(env, from, to, now, by) {
  const list = (await all(env.DB.prepare("SELECT id,data FROM cage_docs WHERE coll='players' AND deleted=0"))).map((r) => { try { return { id: r.id, d: JSON.parse(r.data) || {} }; } catch { return { id: r.id, d: {} }; } });
  const has = (no) => (x) => x.d.no && normNo(String(x.d.no).trim().replace(/^#/, '')) === normNo(no);
  const olds = list.filter(has(from)); let keep = list.find(has(to));
  const stmts = [], REV = '(SELECT rev FROM cage_meta WHERE id=1)';
  const put = (id, d) => stmts.push(env.DB.prepare(`UPDATE cage_docs SET data=?,version=version+1,rev=${REV},updated=?,updated_by=? WHERE coll='players' AND id=?`).bind(JSON.stringify(d), now, by, id));
  for (const o of olds) {
    if (!keep) { o.d.no = to; keep = o; put(o.id, o.d); continue; }
    const k = keep.d, sum = (f) => (Number(k[f]) || 0) + (Number(o.d[f]) || 0);
    if (Number(o.d.openDep) || Number(o.d.openLoan)) { k.openDep = sum('openDep'); k.openLoan = sum('openLoan'); }
    if (o.d.account && !k.account) Object.assign(k, { account: true, acctType: o.d.acctType || k.acctType, under: null });
    put(keep.id, k);
    // Only values ("player":"<id>", "p":"<id>" …), never keys.
    const was = ':' + JSON.stringify(o.id), is = ':' + JSON.stringify(keep.id);
    stmts.push(env.DB.prepare(`UPDATE cage_docs SET data=replace(data,?,?),version=version+1,rev=${REV},updated=? WHERE coll IN ('entries','players','corrections') AND deleted=0 AND instr(data,?)>0`).bind(was, is, now, was),
      env.DB.prepare('UPDATE ppm_holds SET cage_player=? WHERE cage_player=?').bind(keep.id, o.id),
      env.DB.prepare(`UPDATE cage_docs SET data='null',deleted=1,version=version+1,rev=${REV},updated=?,updated_by=? WHERE coll='players' AND id=?`).bind(now, by, o.id));
  }
  stmts.push(env.DB.prepare(`UPDATE cage_docs SET data=json_set(data,'$.memberNo',?),version=version+1,rev=${REV},updated=? WHERE coll='entries' AND deleted=0 AND json_extract(data,'$.memberNo')=?`).bind(to, now, from));
  return [env.DB.prepare('UPDATE cage_meta SET rev=rev+1 WHERE id=1'), ...stmts];
}

// Nickname or nationality changed in Admin: the cage keeps its own copy of the player, so it follows. The cage name is only replaced
// when it was the old nickname (or the full name of a member without one); a name the cage chose itself stays.
async function cageRename(env, m, fields, now, by) {
  const label = (x) => (x.nickname || '').trim() || displayName(x), was = label(m), is = label({ ...m, ...fields }), nick = is !== was, nat = 'nationality' in fields && fields.nationality !== m.nationality;
  if (!nick && !nat) return [];
  const key = (s) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, ''), stmts = [];
  for (const r of await all(env.DB.prepare("SELECT id,data FROM cage_docs WHERE coll='players' AND deleted=0"))) {
    let d; try { d = JSON.parse(r.data); } catch { continue; }
    if (!d || !d.no || normNo(String(d.no).trim().replace(/^#/, '')) !== m.member_no) continue;
    // json_set on the two fields only: the account settings the cage may be saving at this moment are not touched.
    if (nick && key(d.name) === key(was)) stmts.push(env.DB.prepare("UPDATE cage_docs SET data=json_set(data,'$.name',?),version=version+1,rev=(SELECT rev FROM cage_meta WHERE id=1),updated=?,updated_by=? WHERE coll='players' AND id=?").bind(is, now, by, r.id));
    if (nat) stmts.push(env.DB.prepare("UPDATE cage_docs SET data=json_set(data,'$.nat',?),version=version+1,rev=(SELECT rev FROM cage_meta WHERE id=1),updated=?,updated_by=? WHERE coll='players' AND id=?").bind(fields.nationality, now, by, r.id));
  }
  return stmts.length ? [env.DB.prepare('UPDATE cage_meta SET rev=rev+1 WHERE id=1'), ...stmts] : [];
}

async function renumberWaitlist(env, from, to) {
  const room = await env.DB.prepare('SELECT version,data FROM room WHERE id=1').first();
  if (!room || !room.data.includes(from)) return;
  const st = JSON.parse(room.data); let hit = false;
  for (const q of [...(st.queue || []), ...Object.values(st.calls || {})]) if (q && q.member_no === from) { q.member_no = to; hit = true; }
  if (hit) await env.DB.prepare('UPDATE room SET version=version+1,data=? WHERE id=1 AND version=?').bind(JSON.stringify(st), room.version).run();
}

// Existing members who look like the same person: same nickname, phone, passport, or full name + birthday.
async function possibleDuplicates(env, f) {
  const conds = [], args = [];
  if (f.nickname) { conds.push('lower(nickname)=lower(?)'); args.push(f.nickname); }
  const phone = String(f.phone || '').replace(/\D/g, '');
  if (phone.length >= 7) { conds.push("replace(replace(replace(replace(replace(phone,' ',''),'-',''),'+',''),'(',''),')','') LIKE ?"); args.push('%' + phone.slice(-9)); }
  if (f.passport_id) { conds.push('lower(passport_id)=lower(?)'); args.push(f.passport_id); }
  if (f.birthday && (f.surname || f.family_name)) { conds.push('(birthday=? AND lower(surname)=lower(?) AND lower(family_name)=lower(?))'); args.push(f.birthday, f.surname || '', f.family_name || ''); }
  if (!conds.length) return [];
  const rows = await all(env.DB.prepare(`SELECT * FROM members WHERE ${conds.join(' OR ')} ORDER BY member_no LIMIT 5`).bind(...args));
  return rows.map((m) => {
    const why = [];
    if (f.nickname && m.nickname.toLowerCase() === f.nickname.toLowerCase()) why.push('nickname');
    if (phone.length >= 7 && m.phone.replace(/\D/g, '').endsWith(phone.slice(-9))) why.push('phone');
    if (f.passport_id && m.passport_id.toLowerCase() === f.passport_id.toLowerCase()) why.push('passport');
    if (f.birthday && m.birthday === f.birthday && (f.surname || f.family_name)) why.push('name + birthday');
    return { member_no: m.member_no, name: displayName(m), nickname: m.nickname, nationality: m.nationality, why };
  });
}

async function createMember(env, now, fields, groupId, source, actor, wantedNo) {
  const used = wantedNo ? null : await usedNumbers(env);
  for (let tries = 0; tries < 5; tries++) {
    let no = wantedNo;
    if (!no) { const n = smallestFree(used); used.add(n); no = formatNo(n); }
    const cols = PROFILE_FIELDS.filter((k) => fields[k]);
    try {
      const results = await env.DB.batch([
        env.DB.prepare(`INSERT INTO members(member_no,${cols.concat(['group_id', 'source', 'created_at', 'updated_at']).join(',')}) VALUES(?,${marks(cols.length + 4)})`)
          .bind(no, ...cols.map((k) => fields[k]), groupId, source, now, now),
        ...(groupId ? [env.DB.prepare('INSERT INTO member_group_history(member_id,group_id,effective_from,changed_by,note,created_at) SELECT id,?,?,?,?,? FROM members WHERE member_no=?')
          .bind(groupId, now, str(actor, 60), 'Initial group', now, no)] : []),
        env.DB.prepare("INSERT INTO audit_log(at,actor,action,member_id,detail) SELECT ?,?,'member.create',id,? FROM members WHERE member_no=?").bind(now, str(actor, 60), source, no)
      ]);
      return { member_no: no, results };
    } catch (e) {
      if (wantedNo || !/UNIQUE/i.test(String(e && e.message))) throw e;
    }
  }
  throw new Error('Could not allocate a member number');
}

// One spelling per country, so reports never split "Taiwan" and "Taiwanese".
export const NATIONALITIES = ['Taiwan', 'Philippines', 'South Korea', 'Japan', 'Hong Kong', 'Macau', 'China', 'Singapore', 'Thailand', 'Indonesia', 'Malaysia', 'Vietnam', 'India', 'United States', 'Canada', 'Australia', 'United Kingdom'];
const NAT_ALIASES = {
  'Taiwan': ['taiwan', 'taiwanese', 'tw', 'twn', 'roc', 'republic of china', 'taiwan roc', '台灣', '臺灣', '中華民國', '台湾'],
  'Philippines': ['philippines', 'philippine', 'filipino', 'filipina', 'ph', 'phl', 'pilipinas', '菲律賓', '菲律宾'],
  'South Korea': ['south korea', 'korea', 'korean', 'republic of korea', 'rok', 'kr', 'kor', '韓國', '韩国', '대한민국', '한국'],
  'Japan': ['japan', 'japanese', 'jp', 'jpn', '日本'],
  'Hong Kong': ['hong kong', 'hongkong', 'hk', 'hkg', 'hong kong sar', '香港'],
  'Macau': ['macau', 'macao', 'mo', 'mac', '澳門', '澳门'],
  'China': ['china', 'chinese', 'prc', 'cn', 'chn', "people's republic of china", 'mainland china', '中國', '中国', '大陸', '大陆'],
  'Singapore': ['singapore', 'singaporean', 'sg', 'sgp', '新加坡'],
  'Thailand': ['thailand', 'thai', 'th', 'tha', '泰國', '泰国'],
  'Indonesia': ['indonesia', 'indonesian', 'id', 'idn', '印尼', '印度尼西亞', '印度尼西亚'],
  'Malaysia': ['malaysia', 'malaysian', 'my', 'mys', '馬來西亞', '马来西亚'],
  'Vietnam': ['vietnam', 'viet nam', 'vietnamese', 'vn', 'vnm', '越南'],
  'India': ['india', 'indian', 'in', 'ind', '印度'],
  'United States': ['united states', 'united states of america', 'usa', 'us', 'u.s.', 'u.s.a.', 'america', 'american', '美國', '美国'],
  'Canada': ['canada', 'canadian', 'ca', 'can', '加拿大'],
  'Australia': ['australia', 'australian', 'au', 'aus', '澳洲', '澳大利亞', '澳大利亚'],
  'United Kingdom': ['united kingdom', 'uk', 'u.k.', 'gb', 'gbr', 'great britain', 'britain', 'british', 'england', 'english', '英國', '英国']
};
const NAT_LOOKUP = new Map(Object.entries(NAT_ALIASES).flatMap(([name, list]) => list.map((a) => [a, name])));
export function normNationality(v) {
  const s = str(v, 60);
  return NAT_LOOKUP.get(s.toLowerCase().replace(/\s+/g, ' ').trim()) || s;
}
function pickFields(b) {
  const out = {};
  for (const k of PROFILE_FIELDS) if (k in b) out[k] = str(b[k], LIMITS[k]);
  if ('nationality' in out) out.nationality = normNationality(out.nationality);
  return out;
}

// Move a member to a group with their whole history: every past session and reward counts for the new group.
function moveGroup(env, now, m, groupId, actor, note) {
  return [
    env.DB.prepare('UPDATE play_sessions SET group_id=? WHERE member_id=?').bind(groupId, m.id),
    env.DB.prepare('UPDATE rewards SET group_id=? WHERE member_id=?').bind(groupId, m.id),
    env.DB.prepare('DELETE FROM member_group_history WHERE member_id=?').bind(m.id),
    env.DB.prepare('INSERT INTO member_group_history(member_id,group_id,effective_from,changed_by,note,created_at) VALUES(?,?,?,?,?,?)').bind(m.id, groupId, 0, actor, ('All past hours moved' + (note ? ' · ' + note : '')).slice(0, 200), now),
    env.DB.prepare('UPDATE members SET group_id=?,updated_at=? WHERE id=?').bind(groupId, now, m.id),
    env.DB.prepare('INSERT INTO audit_log(at,actor,action,member_id,detail) VALUES(?,?,?,?,?)').bind(now, String(actor || '').slice(0, 60), 'member.group', m.id, `${m.group_id || 'none'} → ${groupId || 'none'} · all past hours and rewards moved${note ? ' · ' + note : ''}`.slice(0, 500))
  ];
}

export async function handleMembersApi(req, env, path, now, reply, user, role = 'admin') {
  // master (set in wrangler.toml MASTER_USERS) > admin (manager) > staff.
  const manager = role !== 'staff';
  const master = role === 'master';
  const managerOnly = () => bad(reply, 'Manager only.', 403);
  const masterOnly = () => bad(reply, 'Only the master account can do this.', 403);
  // The signed-in staff account is the actor in every log entry; the typed name is only a fallback for old sessions.
  const who = (b) => str(user, 60) || str(b && b.staff, 60);
  const url = new URL(req.url);
  const method = req.method;
  const groups = await loadGroups(env);
  const parts = path.split('/').filter(Boolean).map(decodeURIComponent);

  // ----- PPM back-fill -----
  if (path === '/ppm/sync' && method === 'POST') {
    const row = await env.DB.prepare('SELECT data FROM ppm WHERE id=1').first();
    return reply(await ingestPpm(env, row ? JSON.parse(row.data) : [], now));
  }

  // ----- groups -----
  if (parts[0] === 'groups' && parts.length === 1 && method === 'GET') {
    const counts = await all(env.DB.prepare("SELECT group_id,COUNT(*) n FROM members WHERE status='active' GROUP BY group_id"));
    const byGroup = new Map(counts.map((c) => [c.group_id, c.n]));
    // Retired groups (active=0) are hidden unless someone is still in them.
    return reply({ groups: [...groups.values()].filter((g) => g.active !== 0 || byGroup.get(g.id)).map((g) => ({ ...g, members: byGroup.get(g.id) || 0 })), unassigned: byGroup.get(null) || 0 });
  }
  if (parts[0] === 'groups' && parts[1] === 'summary' && method === 'GET') {
    const r = await range(env, url, now);
    const play = await all(env.DB.prepare(`SELECT ps.group_id, ps.member_id, SUM(ps.active_seconds) secs, COUNT(*) sessions, COUNT(DISTINCT ps.play_date) days, MAX(ps.start_at) last,
        m.member_no, m.surname, m.middle_name, m.family_name, m.nickname, m.nationality, m.group_id AS current_group
      FROM play_sessions ps JOIN members m ON m.id=ps.member_id
      WHERE ps.start_at>=? AND ps.start_at<? GROUP BY ps.group_id, ps.member_id`).bind(r.start, r.end));
    const daysBy = new Map(); // visit days counted by business day, not calendar date
    {
      for (const x of await all(env.DB.prepare('SELECT group_id, member_id, start_at FROM play_sessions WHERE member_id IS NOT NULL AND start_at>=? AND start_at<?').bind(r.start, r.end))) {
        const k = (x.group_id || '') + '|' + x.member_id; if (!daysBy.has(k)) daysBy.set(k, new Set()); daysBy.get(k).add(r.dayOf(x.start_at));
      }
      for (const p of play) { const set = daysBy.get((p.group_id || '') + '|' + p.member_id); if (set) p.days = set.size; }
    }
    const rw = await all(env.DB.prepare(`SELECT rw.group_id, rw.member_id, SUM(rw.amount) amt, m.member_no, m.surname, m.middle_name, m.family_name, m.nickname, m.nationality, m.group_id AS current_group
      FROM rewards rw JOIN members m ON m.id=rw.member_id
      WHERE rw.voided=0 AND rw.approved_at IS NOT NULL AND rw.given_at>=? AND rw.given_at<? GROUP BY rw.group_id, rw.member_id`).bind(r.start, r.end));
    const pendingRw = await env.DB.prepare('SELECT COUNT(*) n, COALESCE(SUM(amount),0) amt FROM rewards WHERE voided=0 AND approved_at IS NULL').first();
    const unassigned = await env.DB.prepare("SELECT COUNT(*) n FROM members WHERE group_id IS NULL AND status='active'").first();
    const unmatched = await env.DB.prepare('SELECT COUNT(*) n, COALESCE(SUM(active_seconds),0) secs FROM play_sessions WHERE member_id IS NULL AND start_at>=? AND start_at<?').bind(r.start, r.end).first();
    const buckets = new Map();
    const bucket = (gid) => {
      const key = gid || '';
      if (!buckets.has(key)) {
        const g = gid ? groups.get(gid) : null;
        buckets.set(key, { id: gid, name: g ? g.name : 'No group', kind: g ? g.kind : 'none', label: g ? g.label || '' : '', owner: g ? g.owner : '', seconds: 0, rewards: 0, players: new Map() });
      }
      return buckets.get(key);
    };
    const dupsG = await dupNicknames(env);
    const player = (b, row) => {
      if (!b.players.has(row.member_id)) {
        const cg = row.current_group;
        b.players.set(row.member_id, { member_no: row.member_no, name: displayName(row), nickname: nickLabel(row, dupsG), seconds: 0, sessions: 0, days: 0, last: null, rewards: 0, playing_now: null,
          moved_to: cg !== row.group_id ? (cg ? (groups.get(cg) || {}).name || cg : 'No group') : null });
      }
      return b.players.get(row.member_id);
    };
    for (const g of groups.values()) if (g.active !== 0) bucket(g.id); // retired groups only appear if they still have data
    // Current members of each group, even with no finished play in this period.
    const current = await all(env.DB.prepare("SELECT id AS member_id, member_no, surname, middle_name, family_name, nickname, nationality, group_id, group_id AS current_group FROM members WHERE status='active' AND group_id IS NOT NULL"));
    for (const row of current) { const b = bucket(row.group_id); player(b, row); }
    // Players at a table right now count for their current group, shown separately until they leave.
    const live = await liveSeats(env);
    const groupOfMember = new Map(current.map((c) => [c.member_id, c.group_id]));
    for (const row of play) { const b = bucket(row.group_id); const p = player(b, row); p.seconds += row.secs; p.sessions += row.sessions; p.days += row.days; p.last = row.last; b.seconds += row.secs; }
    // Players still at a table count too (time so far), for their current group, when they sat down inside the range.
    for (const x of live) {
      if (!x.member_id || x.started == null || x.started < r.start || x.started >= r.end) continue;
      const gid = groupOfMember.get(x.member_id) || null;
      const b = bucket(gid);
      b.live_seconds = (b.live_seconds || 0) + x.active_seconds; b.playing_now = (b.playing_now || 0) + 1;
      const p = b.players.get(x.member_id); if (!p) continue;
      p.playing_now = { table: x.table, seat: x.seat, seconds: x.active_seconds };
      p.seconds += x.active_seconds; p.sessions += 1; b.seconds += x.active_seconds;
      const k = (gid || '') + '|' + x.member_id, day = r.dayOf(x.started);
      if (!daysBy.has(k)) daysBy.set(k, new Set());
      if (!daysBy.get(k).has(day)) { daysBy.get(k).add(day); p.days += 1; }
      p.last = Math.max(p.last || 0, x.started);
    }
    for (const row of rw) { const b = bucket(row.group_id); const p = player(b, row); p.rewards += row.amt; b.rewards += row.amt; }
    const list = [...buckets.values()].map((b) => {
      const players = [...b.players.values()].sort((x, y) => y.seconds - x.seconds || (y.playing_now ? 1 : 0) - (x.playing_now ? 1 : 0) || x.member_no.localeCompare(y.member_no));
      return { ...b, players, player_count: players.filter((p) => p.seconds > 0).length, member_count: current.filter((c) => (c.group_id || '') === (b.id || '')).length, live_seconds: b.live_seconds || 0, playing_now: b.playing_now || 0 };
    });
    list.sort((a, b) => ((groups.get(a.id) || { sort: 99 }).sort - (groups.get(b.id) || { sort: 99 }).sort));
    return reply({ from: r.from, to: r.to, groups: list, total_seconds: list.reduce((s, b) => s + b.seconds, 0), total_rewards: list.reduce((s, b) => s + b.rewards, 0),
      pending_rewards: pendingRw.n, pending_amount: pendingRw.amt,
      unassigned_members: unassigned.n, unmatched_sessions: unmatched.n, unmatched_seconds: unmatched.secs });
  }

  // Operator / Agent overview: every group's share of the room for a month and the month before — players, playing hours, visit days.
  // Operators = groups whose label says Operator; In-House; players with no group; guests without a member card (hours only).
  if (parts[0] === 'groups' && parts[1] === 'overview' && parts.length === 2 && method === 'GET') {
    const today = (await businessDay(env, now)).day;
    const qm = str(url.searchParams.get('month'), 7);
    const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(qm) ? qm : today.slice(0, 7);
    const lastDay = (m) => plusDays(plusDays(m + '-01', 32).slice(0, 8) + '01', -1);
    const prevMonth = plusDays(month + '-01', -1).slice(0, 7);
    const roleOf = (g) => (g.kind === 'inhouse' ? 'house' : /operator/i.test(g.label || '') ? 'operator' : 'agent');
    const live = month === today.slice(0, 7) ? await liveSeats(env) : [];
    const liveGroup = new Map();
    for (const part of chunks([...new Set(live.map((x) => x.member_id).filter(Boolean))], 90)) if (part.length)
      (await all(env.DB.prepare(`SELECT id, group_id FROM members WHERE id IN (${marks(part.length)})`).bind(...part))).forEach((m) => liveGroup.set(m.id, m.group_id || null));
    const rows = new Map(), totals = {}, months = {};
    const row = (key) => {
      if (!rows.has(key)) {
        const g = groups.get(key);
        const base = g ? { id: g.id, name: g.name, label: g.label || '', role: roleOf(g), active: g.active !== 0 }
          : key === '_guest' ? { id: null, name: 'Guests (no member card)', label: '', role: 'guest', active: true } : { id: null, name: 'No agent', label: '', role: 'none', active: true };
        rows.set(key, { ...base, m: { this: { seconds: 0, players: new Set(), visits: new Set(), playing_now: 0 }, last: { seconds: 0, players: new Set(), visits: new Set(), playing_now: 0 } } });
      }
      return rows.get(key);
    };
    for (const g of groups.values()) if (g.active !== 0) row(g.id);
    for (const [key, m] of [['this', month], ['last', prevMonth]]) {
      const to = key === 'this' && month === today.slice(0, 7) ? today : lastDay(m);
      const r = await range(env, new URL(`https://x/?from=${m}-01&to=${to}`), now);
      months[key] = { month: m, from: r.from, to: r.to };
      // One player = one group for the whole month: all of a member's hours go to the group of their latest session in the month
      // (the current group while they are at a table), so nobody is counted twice when they changed group.
      const T = { seconds: 0, players: new Set(), visits: new Set() };
      const mem = new Map(); // member_id -> { seconds, visits:Set, gid, at, now }
      const take = (gid, memberId, t, secs, now_) => {
        if (!memberId) { const x = row('_guest').m[key]; x.seconds += secs; T.seconds += secs; if (now_) x.playing_now += 1; return; }
        if (!mem.has(memberId)) mem.set(memberId, { seconds: 0, visits: new Set(), gid: null, at: -Infinity, now: 0 });
        const m_ = mem.get(memberId); m_.seconds += secs; m_.visits.add(r.dayOf(t)); if (now_) m_.now += 1;
        if (now_ ? true : t >= m_.at && m_.now === 0) { m_.gid = gid || null; m_.at = now_ ? Infinity : t; }
      };
      for (const p of await all(env.DB.prepare('SELECT group_id, member_id, start_at, active_seconds FROM play_sessions WHERE start_at>=? AND start_at<?').bind(r.start, r.end)))
        take(p.group_id, p.member_id, p.start_at, p.active_seconds || 0, false);
      if (key === 'this') for (const x of live) {
        if (x.started == null || x.started < r.start || x.started >= r.end) continue;
        take(x.member_id ? liveGroup.get(x.member_id) : null, x.member_id || null, x.started, x.active_seconds || 0, true);
      }
      for (const [memberId, m_] of mem) {
        const x = row(m_.gid && groups.has(m_.gid) ? m_.gid : '_none').m[key];
        x.seconds += m_.seconds; T.seconds += m_.seconds; x.playing_now += m_.now;
        x.players.add(memberId); T.players.add(memberId);
        for (const d of m_.visits) { x.visits.add(memberId + '|' + d); T.visits.add(memberId + '|' + d); }
      }
      totals[key] = { seconds: T.seconds, players: T.players.size, visits: T.visits.size };
    }
    const order = { operator: 0, agent: 1, house: 2, none: 3, guest: 4 };
    const pos = [...groups.keys()];
    const out = [...rows.entries()].map(([, x]) => {
      const m = {}; for (const k of ['this', 'last']) { const y = x.m[k]; m[k] = { seconds: y.seconds, players: y.players.size, visits: y.visits.size, playing_now: y.playing_now }; }
      return { id: x.id, name: x.name, label: x.label, role: x.role, active: x.active, this: m.this, last: m.last };
    }).filter((x) => x.active || x.this.seconds) // a closed group is not shown in a month it had no play (its earlier months still count in the room total)
      .filter((x) => (x.role !== 'none' && x.role !== 'guest') || x.this.seconds || x.last.seconds)
      .sort((a, b) => order[a.role] - order[b.role] || (a.id ? pos.indexOf(a.id) : 99) - (b.id ? pos.indexOf(b.id) : 99));
    return reply({ months, totals, groups: out });
  }

  // Agent report: one agent's players for a month and the month before — hours, visit days, hours by game level.
  if (parts[0] === 'groups' && parts.length === 3 && parts[2] === 'report' && method === 'GET') {
    const g = groups.get(parts[1]);
    if (!g) return bad(reply, 'Agent not found.', 404);
    const today = (await businessDay(env, now)).day;
    const qm = str(url.searchParams.get('month'), 7);
    const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(qm) ? qm : today.slice(0, 7);
    const lastDay = (m) => plusDays(plusDays(m + '-01', 32).slice(0, 8) + '01', -1);
    const prevMonth = plusDays(month + '-01', -1).slice(0, 7);
    const level = (blinds, game) => (String(blinds || '').replace(/\s*\/\s*/g, '/').trim() || '?') + (game ? ' ' + game : '');
    const bb = (lv) => { const n = Number(String(lv).split(' ')[0].split('/').pop().replace(/,/g, '')); return Number.isFinite(n) ? n : 0; };
    const dups = await dupNicknames(env);
    const players = new Map();
    const player = (row) => {
      if (!players.has(row.member_id)) players.set(row.member_id, { member_no: row.member_no, name: displayName(row), nickname: nickLabel(row, dups), in_group: row.current_group === g.id, playing_now: null,
        months: { this: { seconds: 0, days: new Set(), levels: {} }, last: { seconds: 0, days: new Set(), levels: {} } } });
      return players.get(row.member_id);
    };
    for (const row of await all(env.DB.prepare("SELECT id AS member_id, member_no, surname, middle_name, family_name, nickname, nationality, group_id AS current_group FROM members WHERE status='active' AND group_id=?").bind(g.id))) player(row);
    const months = {};
    const live = month === today.slice(0, 7) ? await liveSeats(env) : [];
    for (const [key, m] of [['this', month], ['last', prevMonth]]) {
      const to = key === 'this' && month === today.slice(0, 7) ? today : lastDay(m);
      const r = await range(env, new URL(`https://x/?from=${m}-01&to=${to}`), now);
      months[key] = { month: m, from: r.from, to: r.to };
      const rows = await all(env.DB.prepare(`SELECT ps.member_id, ps.start_at, ps.active_seconds, ps.blinds, ps.game_type, m.member_no, m.surname, m.middle_name, m.family_name, m.nickname, m.nationality, m.group_id AS current_group
        FROM play_sessions ps JOIN members m ON m.id=ps.member_id WHERE ps.group_id=? AND ps.start_at>=? AND ps.start_at<?`).bind(g.id, r.start, r.end));
      const add = (p, t, secs, lv) => { const x = p.months[key]; x.seconds += secs; x.days.add(r.dayOf(t)); x.levels[lv] = (x.levels[lv] || 0) + secs; };
      for (const row of rows) add(player(row), row.start_at, row.active_seconds || 0, level(row.blinds, row.game_type));
      if (key === 'this') for (const x of live) {
        if (!x.member_id || x.started == null || x.started < r.start || x.started >= r.end || !players.has(x.member_id) || !players.get(x.member_id).in_group) continue;
        const p = players.get(x.member_id); p.playing_now = { table: x.table, seat: x.seat, seconds: x.active_seconds };
        add(p, x.started, x.active_seconds, level(x.blinds, x.game_type));
      }
    }
    const out = [...players.values()].map((p) => {
      const m = {};
      for (const k of ['this', 'last']) { const x = p.months[k]; m[k] = { seconds: x.seconds, days: x.days.size, levels: Object.entries(x.levels).map(([lv, s]) => ({ level: lv, seconds: s })).sort((a, b) => bb(b.level) - bb(a.level) || b.seconds - a.seconds) }; }
      return { member_no: p.member_no, name: p.name, nickname: p.nickname, in_group: p.in_group, playing_now: p.playing_now, this: m.this, last: m.last };
    }).sort((a, b) => b.this.seconds - a.this.seconds || b.last.seconds - a.last.seconds || a.member_no.localeCompare(b.member_no));
    const totals = {};
    for (const k of ['this', 'last']) {
      const lv = {}; for (const p of out) for (const x of p[k].levels) lv[x.level] = (lv[x.level] || 0) + x.seconds;
      totals[k] = { seconds: out.reduce((s, p) => s + p[k].seconds, 0), days: out.reduce((s, p) => s + p[k].days, 0), players: out.filter((p) => p[k].seconds > 0).length, levels: lv };
    }
    const levels = [...new Set([...Object.keys(totals.this.levels), ...Object.keys(totals.last.levels)])].sort((a, b) => bb(b) - bb(a) || a.localeCompare(b))
      .map((lv) => ({ level: lv, this: totals.this.levels[lv] || 0, last: totals.last.levels[lv] || 0 }));
    for (const k of ['this', 'last']) delete totals[k].levels;
    return reply({ agent: { id: g.id, name: g.name, owner: g.owner, label: g.label || '' }, months, totals, levels, players: out });
  }

  // ----- members list / search -----
  if (parts[0] === 'members' && parts.length === 1 && method === 'GET') {
    const q = str(url.searchParams.get('q'), 60);
    const group = str(url.searchParams.get('group'), 30);
    const limit = Math.min(200, Math.max(1, Number(url.searchParams.get('limit')) || 50));
    const offset = Math.max(0, Number(url.searchParams.get('offset')) || 0);
    const where = [], args = [];
    if (q) {
      const like = '%' + likeEscape(q) + '%', pre = likeEscape(q) + '%';
      const digits = /^\d{1,6}$/.test(q) ? 'EV-' + likeEscape(q) + '%' : pre;
      where.push("(member_no LIKE ? ESCAPE '\\' OR member_no LIKE ? ESCAPE '\\' OR nickname LIKE ? ESCAPE '\\' OR surname LIKE ? ESCAPE '\\' OR family_name LIKE ? ESCAPE '\\' OR telegram LIKE ? ESCAPE '\\' OR phone LIKE ? ESCAPE '\\')");
      args.push(pre, digits, like, like, like, like, like);
    }
    if (url.searchParams.get('incomplete') === '1') where.push("source='ppm' AND COALESCE(surname,'')='' AND COALESCE(family_name,'')=''");
    if (group === 'unassigned') where.push('group_id IS NULL');
    else if (group) { where.push('group_id=?'); args.push(group); }
    const status = str(url.searchParams.get('status'), 20);
    if (STATUSES.includes(status)) { where.push('status=?'); args.push(status); }
    const sqlWhere = where.length ? 'WHERE ' + where.join(' AND ') : '';
    // sort=new: active members first, newest added on top; sort=last: most recent finished session first; else member number.
    const sort = url.searchParams.get('sort');
    const tail = sort === 'last' ? 'last_play IS NULL, last_play DESC, member_no' : sort === 'new' ? "CASE WHEN status='active' THEN 0 ELSE 1 END, created_at DESC, member_no DESC" : 'member_no';
    const order = q ? `ORDER BY CASE WHEN lower(member_no)=lower(?) OR lower(member_no)=lower(?) OR lower(nickname)=lower(?) THEN 0 ELSE 1 END, ${tail}` : `ORDER BY ${tail}`;
    const rows = await all(env.DB.prepare(`SELECT members.*, EXISTS(SELECT 1 FROM member_photos p WHERE p.member_id=members.id) AS has_photo, (SELECT MAX(end_at) FROM play_sessions ps WHERE ps.member_id=members.id) AS last_play FROM members ${sqlWhere} ${order} LIMIT ? OFFSET ?`).bind(...args, ...(q ? [q, normNo(q), q] : []), limit, offset));
    const total = await env.DB.prepare(`SELECT COUNT(*) n FROM members ${sqlWhere}`).bind(...args).first();
    const dups = await dupNicknames(env);
    return reply({ members: rows.map((m) => ({ ...publicMember(m, groups, dups), last_play: m.last_play ?? null })), total: total.n });
  }
  if (parts[0] === 'members' && parts.length === 1 && method === 'POST') {
    const b = await readJson(req);
    const fields = pickFields(b);
    if (!fields.surname && !fields.family_name && !fields.nickname) return bad(reply, 'Name or nickname is required.');
    const groupId = b.group_id ? str(b.group_id, 30) : null;
    // Quick add from PPM while seating: nickname, nationality and group are all required; the rest is filled in later.
    const quick = b.quick === true;
    if (quick && (!fields.nickname || !fields.nationality || !groupId)) return bad(reply, 'Nickname, nationality and player group are all required.');
    if (groupId && (!groups.has(groupId) || groups.get(groupId).active === 0)) return bad(reply, 'Unknown group.');
    if (!b.confirm_duplicate) {
      const dups = await possibleDuplicates(env, fields);
      if (dups.length) return reply({ error: 'This player may already be a member.', code: 'possible_duplicate', matches: dups }, 409);
    }
    const wanted = b.member_no ? normNo(b.member_no) : '';
    if (wanted && await memberByNo(env, wanted)) return bad(reply, 'Member number already used.', 409);
    if (wanted && await memberByOldNo(env, wanted)) {
      if (!master) return bad(reply, 'That number was used before. Ask the master account.', 409);
      await env.DB.prepare('DELETE FROM member_number_history WHERE old_no=? COLLATE NOCASE').bind(wanted).run();
    }
    const created = await createMember(env, now, fields, groupId, quick ? 'ppm' : 'staff', who(b), quick ? null : wanted || null);
    if (quick) await env.DB.prepare("UPDATE audit_log SET detail=? WHERE action='member.create' AND at=? AND member_id=(SELECT id FROM members WHERE member_no=?)")
      .bind(str(`Added in PPM while seating${b.where ? ' at ' + str(b.where, 40) : ''}: ${fields.nickname} · ${fields.nationality} · ${groups.get(groupId).name}`, 500), now, created.member_no).run();
    const remark = str(b.staff_notes, 4000);
    if (remark) await env.DB.prepare('UPDATE members SET staff_notes=? WHERE member_no=?').bind(remark, created.member_no).run();
    return reply({ ok: true, member_no: created.member_no });
  }
  if (parts[0] === 'members' && parts[1] === 'import' && method === 'POST') {
    if (!manager) return managerOnly();
    const b = await readJson(req, 1000000);
    const rows = Array.isArray(b.rows) ? b.rows.slice(0, 100) : [];
    const actor = who(b) || 'import';
    const result = { created: 0, skipped: 0, errors: [] };
    const nos = rows.map((r) => (r.member_no ? normNo(r.member_no) : '')).filter(Boolean);
    const passports = rows.map((r) => str(r.passport_id, 40)).filter(Boolean);
    const existingNos = new Set(), existingPassports = new Set();
    if (nos.length) (await all(env.DB.prepare(`SELECT lower(member_no) n FROM members WHERE member_no IN (${marks(nos.length)})`).bind(...nos.map((n) => n.toLowerCase())))).forEach((r) => existingNos.add(r.n));
    if (passports.length) (await all(env.DB.prepare(`SELECT passport_id p FROM members WHERE passport_id IN (${marks(passports.length)})`).bind(...passports))).forEach((r) => existingPassports.add(r.p));
    const usedNos = await usedNumbers(env);
    for (const r of rows) { const m = /^EV-(\d+)$/.exec(r.member_no ? normNo(r.member_no) : ''); if (m) usedNos.add(Number(m[1])); }
    const stmts = [];
    rows.forEach((row, i) => {
      const fields = pickFields(row);
      let no = row.member_no ? normNo(row.member_no) : '';
      if (!fields.surname && !fields.family_name && !fields.nickname) { result.errors.push({ row: i, error: 'No name' }); return; }
      if (no && existingNos.has(no.toLowerCase())) { result.skipped++; return; }
      if (!no && fields.passport_id && existingPassports.has(fields.passport_id)) { result.skipped++; return; }
      const groupText = str(row.group, 30).toLowerCase();
      const group = groupText ? [...groups.values()].find((g) => g.active !== 0 && (g.id === groupText || g.name.toLowerCase() === groupText)) : null;
      if (groupText && !group) result.errors.push({ row: i, error: 'Unknown group "' + row.group + '" — imported without group' });
      if (!no) { const n = smallestFree(usedNos); usedNos.add(n); no = formatNo(n); }
      existingNos.add(no.toLowerCase()); if (fields.passport_id) existingPassports.add(fields.passport_id);
      const cols = PROFILE_FIELDS.filter((k) => fields[k]);
      const created = isDate(str(row.created, 10)) ? dayStart(str(row.created, 10)) : now;
      stmts.push(env.DB.prepare(`INSERT OR IGNORE INTO members(member_no,${cols.concat(['group_id', 'source', 'staff_notes', 'created_at', 'updated_at']).join(',')}) VALUES(?,${marks(cols.length + 5)})`)
        .bind(no, ...cols.map((k) => fields[k]), group ? group.id : null, 'import', str(row.staff_notes, 4000), created, now));
      if (group) stmts.push(env.DB.prepare('INSERT INTO member_group_history(member_id,group_id,effective_from,changed_by,note,created_at) SELECT id,?,?,?,?,? FROM members WHERE member_no=?').bind(group.id, now, actor, 'Imported', now, no));
      result.created++;
    });
    if (stmts.length) {
      stmts.push(audit(env, now, actor, 'member.import', null, `${result.created} created, ${result.skipped} skipped`));
      await env.DB.batch(stmts);
    }
    return reply(result);
  }

  // Smallest free member number, shown in the New member form.
  // PPM: is this typed name a member? If not, suggest the closest members (typos like "NSH" → NASH).
  if (parts[0] === 'members' && parts[1] === 'resolve' && method === 'GET') {
    const ref = str(url.searchParams.get('ref'), 60);
    if (!ref) return bad(reply, 'Type a name or member number.');
    const id = (await matchRefs(env, [ref]))(ref);
    const brief = (m) => ({ member_no: m.member_no, nickname: m.nickname, name: displayName(m), nationality: m.nationality, status: m.status });
    if (id) return reply({ member: brief(await env.DB.prepare('SELECT * FROM members WHERE id=?').bind(id).first()), suggestions: [] });
    const q = ref.toLowerCase().replace(/\s*\(.*\)\s*$/, '').trim();
    const dist = (a, b) => { // Levenshtein, small strings only
      if (Math.abs(a.length - b.length) > 3) return 99;
      const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
      for (let j = 1; j <= b.length; j++) d[0][j] = j;
      for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      return d[a.length][b.length];
    };
    const rows = await all(env.DB.prepare("SELECT * FROM members WHERE status='active'"));
    const scored = [];
    for (const m of rows) {
      let best = 99;
      for (const f of [m.nickname, m.surname, m.family_name, displayName(m)]) {
        const v = String(f || '').toLowerCase().trim(); if (!v || !q) continue;
        let sc = dist(q, v);
        if (q.length >= 3 && (v.startsWith(q) || q.startsWith(v))) sc = Math.min(sc, 1);
        if (q.length >= 3 && v.includes(q)) sc = Math.min(sc, 1.5);
        best = Math.min(best, sc);
      }
      if (best <= Math.max(1, Math.floor(q.length / 3))) scored.push({ m, best });
    }
    scored.sort((a, b) => a.best - b.best || a.m.member_no.localeCompare(b.m.member_no));
    return reply({ member: null, suggestions: scored.slice(0, 5).map((x) => brief(x.m)) });
  }
  // PPM: before closing a table, list players not matched to a member and sessions without a cash-out.
  if (parts[0] === 'sessions' && parts[1] === 'close-check' && method === 'GET') {
    const name = str(url.searchParams.get('table'), 10);
    const ppmRow = await env.DB.prepare('SELECT data FROM ppm WHERE id=1').first();
    const t = (ppmRow ? JSON.parse(ppmRow.data) : []).find((x) => (x.name || 'T' + x.id) === name);
    if (!t) return reply({ unmatched: [], missing_cash_out: [] });
    const finished = (t.sessions || []).filter((s) => s && s.memberId && s.startTime && s.endTime).map((s) => ({ s, key: [name, s.seatId, str(s.memberId, 60), s.startTime, s.endTime].join('|').slice(0, 200) }));
    const db = new Map();
    for (const part of chunks(finished.map((f) => f.key), 45)) {
      (await all(env.DB.prepare(`SELECT ps.session_key, ps.member_id, sr.session_id has_result FROM play_sessions ps LEFT JOIN session_results sr ON sr.session_id=ps.id WHERE ps.session_key IN (${marks(part.length)})`).bind(...part))).forEach((r) => db.set(r.session_key, r));
    }
    const matched = await matchRefs(env, [...finished.map((f) => str(f.s.memberId, 60)), ...(t.seats || []).filter((x) => x.status !== 'idle').map((x) => str(x.memberId, 60))]);
    const live = (await liveSeats(env)).filter((x) => x.table === name);
    const unmatched = [], missing = [];
    for (const f of finished) {
      const row = db.get(f.key), ref = str(f.s.memberId, 60);
      if (row ? !row.member_id : !matched(ref)) unmatched.push({ seat: f.s.seatId, ref, left: true });
      if (row ? !row.has_result : !Number.isSafeInteger(f.s.cashOutAmount)) missing.push({ seat: f.s.seatId, ref, buy_in: f.s.buyInAmount ?? null });
    }
    for (const x of live) if (!x.member_id) unmatched.push({ seat: x.seat, ref: x.ref, left: false });
    return reply({ unmatched, missing_cash_out: missing });
  }
  if (parts[0] === 'members' && parts[1] === 'next-number' && method === 'GET') return reply({ member_no: formatNo(await nextMemberNumber(env)) });

  // ----- one member -----
  if (parts[0] === 'members' && parts[1]) {
    const m = await memberByNo(env, parts[1]);
    if (!m) {
      const moved = method === 'GET' && parts.length === 2 ? await memberByOldNo(env, parts[1]) : null;
      return moved ? reply({ moved_to: moved.member_no }, 301) : bad(reply, 'Member not found.', 404);
    }

    if (parts.length === 2 && method === 'GET') {
      const t30 = now - 30 * DAY;
      // W/L only counts sessions that have a cash-out, against those sessions' own buy-ins.
      const stat = (since, until = 1e12) => env.DB.prepare(`SELECT COUNT(*) sessions, COUNT(DISTINCT ps.play_date) days, COALESCE(SUM(ps.active_seconds),0) secs, COALESCE(SUM(ps.rest_seconds),0) rest_secs,
          COALESCE(SUM(ps.buy_in),0) buy_in, COUNT(sr.session_id) with_cash_out, COALESCE(SUM(sr.cash_out),0) cash_out,
          COALESCE(SUM(CASE WHEN sr.session_id IS NOT NULL THEN sr.cash_out - COALESCE(ps.buy_in,0) END),0) win_loss, COALESCE(SUM(sr.busted),0) busted
        FROM play_sessions ps LEFT JOIN session_results sr ON sr.session_id=ps.id WHERE ps.member_id=? AND ps.start_at>=? AND ps.start_at<?`).bind(m.id, since, until).first();
      const rwSum = (since, until = 1e12) => env.DB.prepare('SELECT COALESCE(SUM(CASE WHEN approved_at IS NOT NULL THEN amount ELSE 0 END),0) amt, COALESCE(SUM(CASE WHEN approved_at IS NULL THEN amount ELSE 0 END),0) pending FROM rewards WHERE member_id=? AND voided=0 AND given_at>=? AND given_at<?').bind(m.id, since, until).first();
      // ?day=YYYY-MM-DD: the same totals for one business day.
      // ?from=&to=: a range of business days (from the start of the first to the end of the last).
      const sp = new URL(req.url).searchParams, dRe = /^\d{4}-\d{2}-\d{2}$/;
      const dayQ = sp.get('day'), fromQ = sp.get('from') || dayQ, toQ = sp.get('to') || dayQ;
      let bdQ = null;
      if (dRe.test(fromQ || '') && dRe.test(toQ || '')) {
        const [a, z] = fromQ <= toQ ? [fromQ, toQ] : [toQ, fromQ];
        const b1 = await businessDay(env, now, a), b2 = a === z ? b1 : await businessDay(env, now, z);
        bdQ = { day: a === z ? a : a + ' – ' + z, from: a, to: z, start: b1.start, end: b2.end, is_today: b2.is_today };
      }
      const [s30, sAll, r30, rAll, sDay, rDay] = await Promise.all([stat(t30), stat(0), rwSum(t30), rwSum(0), bdQ ? stat(bdQ.start, bdQ.end) : null, bdQ ? rwSum(bdQ.start, bdQ.end) : null]);
      { // a game still in progress counts too (time and buy-in so far; no cash-out yet)
        const seat = (await liveSeats(env)).find((x) => x.member_id === m.id && x.started != null);
        if (seat) {
          const bd = await businessDay(env, now);
          const playedToday = await env.DB.prepare('SELECT 1 FROM play_sessions WHERE member_id=? AND start_at>=? LIMIT 1').bind(m.id, bd.start).first();
          for (const st of [s30, sAll, ...(sDay && bdQ.is_today ? [sDay] : [])]) { st.sessions += 1; st.secs += seat.active_seconds; st.rest_secs += seat.rest_seconds; st.buy_in += seat.buy_in || 0; if (!playedToday) st.days += 1; }
        }
      }
      let share = null;
      if (m.group_id) {
        const g = await env.DB.prepare('SELECT COALESCE(SUM(active_seconds),0) secs FROM play_sessions WHERE group_id=? AND start_at>=?').bind(m.group_id, t30).first();
        const mine = await env.DB.prepare('SELECT COALESCE(SUM(active_seconds),0) secs FROM play_sessions WHERE group_id=? AND member_id=? AND start_at>=?').bind(m.group_id, m.id, t30).first();
        share = { group_seconds: g.secs, member_seconds: mine.secs };
      }
      const sessions = await all(env.DB.prepare('SELECT ps.id,ps.play_date,ps.table_name,ps.seat,ps.game_type,ps.blinds,ps.start_at,ps.end_at,ps.active_seconds,ps.rest_seconds,ps.buy_in,ps.transfer_note,ps.group_id,sr.cash_out,sr.busted,sr.entered_by FROM play_sessions ps LEFT JOIN session_results sr ON sr.session_id=ps.id WHERE ps.member_id=? ORDER BY ps.start_at DESC LIMIT 200').bind(m.id));
      const rewards = await all(env.DB.prepare('SELECT id,type,detail,amount,given_at,recorded_by,approved_by,approved_at,voided,void_reason,group_id FROM rewards WHERE member_id=? ORDER BY given_at DESC, id DESC LIMIT 500').bind(m.id));
      const history = await all(env.DB.prepare('SELECT group_id,effective_from,changed_by,note FROM member_group_history WHERE member_id=? ORDER BY effective_from DESC, id DESC').bind(m.id));
      const log = await all(env.DB.prepare('SELECT at,actor,action,detail FROM audit_log WHERE member_id=? ORDER BY at DESC, id DESC LIMIT 50').bind(m.id));
      const gname = (id) => (id ? (groups.get(id) || { name: id }).name : null);
      const pendingBySession = new Map((await all(env.DB.prepare("SELECT id,target_id,summary,requested_by,reason FROM change_requests WHERE status='pending' AND member_id=? AND kind LIKE 'session.%'").bind(m.id))).map((c) => [c.target_id, c]));
      const dupsM = await dupNicknames(env);
      // Still at the table: shown on the profile now, written to Game sessions when the seat is cleared.
      const playing = (await liveSeats(env)).filter((x) => x.member_id === m.id).map((x) => ({ table: x.table, seat: x.seat, ref: x.ref, status: x.status, started: x.started, active_seconds: x.active_seconds, rest_seconds: x.rest_seconds, buy_in: x.buy_in, game_type: x.game_type, blinds: x.blinds, linked: !!x.link_member }));
      return reply({
        playing,
        member: publicMember({ ...m, has_photo: !!(await env.DB.prepare('SELECT 1 x FROM member_photos WHERE member_id=?').bind(m.id).first()) }, groups, dupsM),
        stats: { last30: { ...s30, rewards: r30.amt, rewards_pending: r30.pending }, all: { ...sAll, rewards: rAll.amt, rewards_pending: rAll.pending }, group_share: share,
          ...(sDay ? { day: { ...sDay, rewards: rDay.amt, rewards_pending: rDay.pending, day: bdQ.day, from: bdQ.from, to: bdQ.to, start: bdQ.start, end: bdQ.end, is_today: bdQ.is_today } } : {}) },
        sessions: sessions.map((s) => ({ ...s, group_name: gname(s.group_id), pending_change: pendingBySession.get(s.id) || null })),
        rewards: rewards.map((r) => ({ ...r, group_name: gname(r.group_id) })),
        group_history: history.map((h) => ({ ...h, group_name: gname(h.group_id) })),
        audit: log
      });
    }

    // Master: merge this (duplicate) member into another. Everything moves; this number becomes an alias of the kept one.
    if (parts[2] === 'merge' && method === 'POST') {
      if (!master) return masterOnly();
      const b = await readJson(req, 2000);
      const keep = await memberByNo(env, b.into);
      if (!keep) return bad(reply, 'The member to keep was not found.', 404);
      if (keep.id === m.id) return bad(reply, 'Choose a different member to keep.');
      const fill = {};
      for (const k of PROFILE_FIELDS) if (!keep[k] && m[k]) fill[k] = m[k];
      const notes = [keep.staff_notes, m.staff_notes ? `[from ${m.member_no}] ${m.staff_notes}` : ''].filter(Boolean).join('\n').slice(0, 4000);
      const keepPhoto = await env.DB.prepare('SELECT 1 x FROM member_photos WHERE member_id=?').bind(keep.id).first();
      const moved = await env.DB.prepare('SELECT (SELECT COUNT(*) FROM play_sessions WHERE member_id=?) sessions, (SELECT COUNT(*) FROM rewards WHERE member_id=?) rewards').bind(m.id, m.id).first();
      const sets = Object.keys(fill).map((k) => `${k}=?`).concat(['staff_notes=?', 'updated_at=?']);
      await env.DB.batch([
        env.DB.prepare('UPDATE play_sessions SET member_id=? WHERE member_id=?').bind(keep.id, m.id),
        env.DB.prepare('UPDATE rewards SET member_id=? WHERE member_id=?').bind(keep.id, m.id),
        env.DB.prepare('UPDATE ppm_seat_links SET member_id=? WHERE member_id=?').bind(keep.id, m.id),
        // Member cards: the kept member's own card stays the active one; otherwise this member's card now opens the kept member.
        env.DB.prepare('UPDATE member_cards SET active=0,replaced_at=?,replaced_by=? WHERE member_id=? AND active=1 AND EXISTS (SELECT 1 FROM member_cards k WHERE k.member_id=? AND k.active=1)').bind(now, who(b), m.id, keep.id),
        env.DB.prepare('UPDATE member_cards SET member_id=? WHERE member_id=?').bind(keep.id, m.id),
        // Cage buy-ins waiting for a seat, chips on hold, promotion points, tickets and tournaments.
        env.DB.prepare('UPDATE ppm_waiting SET member_id=?,member_no=? WHERE member_id=?').bind(keep.id, keep.member_no, m.id),
        env.DB.prepare('UPDATE ppm_holds SET member_id=?,member_no=? WHERE member_id=?').bind(keep.id, keep.member_no, m.id),
        env.DB.prepare('UPDATE promo_ledger SET member_id=? WHERE member_id=?').bind(keep.id, m.id),
        env.DB.prepare('UPDATE tickets SET member_id=? WHERE member_id=?').bind(keep.id, m.id),
        env.DB.prepare('UPDATE tickets SET used_member_id=? WHERE used_member_id=?').bind(keep.id, m.id),
        env.DB.prepare('UPDATE tourney_entries SET member_id=?,member_no=? WHERE member_id=?').bind(keep.id, keep.member_no, m.id),
        env.DB.prepare('UPDATE tourney_tx SET member_id=? WHERE member_id=?').bind(keep.id, m.id),
        env.DB.prepare('UPDATE change_requests SET member_id=? WHERE member_id=?').bind(keep.id, m.id),
        env.DB.prepare('UPDATE member_number_history SET member_id=? WHERE member_id=?').bind(keep.id, m.id),
        env.DB.prepare('INSERT OR REPLACE INTO member_number_history(old_no,member_id,changed_at,changed_by) VALUES(?,?,?,?)').bind(m.member_no, keep.id, now, who(b)),
        keepPhoto ? env.DB.prepare('DELETE FROM member_photos WHERE member_id=?').bind(m.id) : env.DB.prepare('UPDATE member_photos SET member_id=? WHERE member_id=?').bind(keep.id, m.id),
        env.DB.prepare('UPDATE audit_log SET member_id=? WHERE member_id=?').bind(keep.id, m.id),
        env.DB.prepare('DELETE FROM member_group_history WHERE member_id=?').bind(m.id),
        env.DB.prepare('DELETE FROM member_sessions WHERE member_id=?').bind(m.id),
        env.DB.prepare(`UPDATE members SET ${sets.join(',')} WHERE id=?`).bind(...Object.values(fill), notes, now, keep.id),
        ...await cageFollow(env, m.member_no, keep.member_no, now, who(b)),
        env.DB.prepare('DELETE FROM members WHERE id=?').bind(m.id),
        audit(env, now, who(b), 'member.merge', keep.id, `${m.member_no} (${displayName(m)}) merged in: ${moved.sessions} sessions, ${moved.rewards} rewards`)
      ]);
      await renumberWaitlist(env, m.member_no, keep.member_no);
      return reply({ ok: true, member_no: keep.member_no, moved });
    }
    // Master: delete a member. Game records go back to Unmatched (by the name PPM had); rewards are removed.
    if (parts[2] === 'delete' && method === 'POST') {
      if (!master) return masterOnly();
      const b = await readJson(req, 2000);
      const has = await env.DB.prepare('SELECT (SELECT COUNT(*) FROM play_sessions WHERE member_id=?) sessions, (SELECT COUNT(*) FROM rewards WHERE member_id=?) rewards').bind(m.id, m.id).first();
      if ((has.sessions || has.rewards) && !b.confirm) return reply({ error: `${m.member_no} has ${has.sessions} game records and ${has.rewards} rewards.`, code: 'has_records', ...has }, 409);
      // Money or points still tied to this member: never dropped by a delete.
      const held = await env.DB.prepare("SELECT (SELECT COUNT(*) FROM ppm_waiting WHERE member_id=? AND status='waiting') waiting, (SELECT COUNT(*) FROM ppm_holds WHERE member_id=? AND release_entry IS NULL) holds, (SELECT COUNT(*) FROM promo_ledger WHERE member_id=?) points").bind(m.id, m.id, m.id).first();
      if (held.waiting || held.holds) return bad(reply, `${m.member_no} has a cage buy-in waiting for a seat or chips on hold. Seat or settle it first, or use "Merge into…".`, 409);
      if (held.points) return bad(reply, `${m.member_no} has promotion points redeemed or adjusted. Use "Merge into…" so they are kept.`, 409);
      await env.DB.batch([
        env.DB.prepare('DELETE FROM member_cards WHERE member_id=?').bind(m.id),
        env.DB.prepare('DELETE FROM ppm_waiting WHERE member_id=?').bind(m.id),
        env.DB.prepare('UPDATE play_sessions SET member_id=NULL WHERE member_id=?').bind(m.id),
        env.DB.prepare('DELETE FROM rewards WHERE member_id=?').bind(m.id),
        env.DB.prepare('DELETE FROM ppm_seat_links WHERE member_id=?').bind(m.id),
        env.DB.prepare('DELETE FROM member_number_history WHERE member_id=?').bind(m.id),
        env.DB.prepare('DELETE FROM member_photos WHERE member_id=?').bind(m.id),
        env.DB.prepare('DELETE FROM member_group_history WHERE member_id=?').bind(m.id),
        env.DB.prepare('DELETE FROM member_sessions WHERE member_id=?').bind(m.id),
        env.DB.prepare('UPDATE audit_log SET member_id=NULL WHERE member_id=?').bind(m.id),
        env.DB.prepare('DELETE FROM members WHERE id=?').bind(m.id),
        audit(env, now, who(b), 'member.delete', null, `${m.member_no} (${displayName(m)}) deleted: ${has.sessions} game records unlinked, ${has.rewards} rewards removed`)
      ]);
      return reply({ ok: true, ...has });
    }

    if (parts[2] === 'number' && method === 'POST') {
      if (!master) return masterOnly();
      const b = await readJson(req, 2000);
      const next = normNo(b.member_no);
      if (!/^[A-Z0-9][A-Z0-9-]{1,29}$/.test(next)) return bad(reply, 'Member number: 2–30 letters, numbers or dashes.');
      if (next === m.member_no.toUpperCase()) return reply({ ok: true, unchanged: true, member_no: m.member_no });
      // A number in use by another member is never allowed; a retired number may be reused by the master to fix a mistake.
      const taken = await env.DB.prepare('SELECT 1 x FROM members WHERE member_no=? COLLATE NOCASE AND id<>?').bind(next, m.id).first();
      if (taken) return bad(reply, 'That member number is already used.', 409);
      // Game records, rewards, photo and group history are linked by the internal id, so they all stay.
      await env.DB.batch([
        env.DB.prepare('DELETE FROM member_number_history WHERE old_no=? COLLATE NOCASE').bind(next),
        env.DB.prepare('INSERT OR REPLACE INTO member_number_history(old_no,member_id,changed_at,changed_by) VALUES(?,?,?,?)').bind(m.member_no, m.id, now, who(b)),
        env.DB.prepare('UPDATE members SET member_no=?,updated_at=? WHERE id=?').bind(next, now, m.id),
        ...await cageFollow(env, m.member_no, next, now, who(b)),
        audit(env, now, who(b), 'member.number', m.id, `${m.member_no} → ${next}`)
      ]);
      await renumberWaitlist(env, m.member_no, next);
      return reply({ ok: true, member_no: next });
    }

    if (parts[2] === 'photo' && parts.length === 3 && method === 'GET') {
      const ph = await env.DB.prepare('SELECT data,updated_at,updated_by FROM member_photos WHERE member_id=?').bind(m.id).first();
      return ph ? reply(ph) : bad(reply, 'No photo.', 404);
    }
    if (parts[2] === 'photo' && parts.length === 3 && method === 'PUT') {
      const b = await readJson(req, PHOTO_MAX + 1000);
      if (!validPhoto(b.data)) return bad(reply, 'Photo must be a JPEG, PNG or WebP image under 400 KB.');
      await env.DB.batch([
        env.DB.prepare('INSERT INTO member_photos(member_id,data,updated_at,updated_by) VALUES(?,?,?,?) ON CONFLICT(member_id) DO UPDATE SET data=excluded.data,updated_at=excluded.updated_at,updated_by=excluded.updated_by').bind(m.id, b.data, now, who(b)),
        audit(env, now, who(b), 'member.photo', m.id, 'Photo updated')
      ]);
      return reply({ ok: true });
    }
    if (parts[2] === 'photo' && parts[3] === 'remove' && method === 'POST') {
      const b = await readJson(req, 2000);
      await env.DB.batch([
        env.DB.prepare('DELETE FROM member_photos WHERE member_id=?').bind(m.id),
        audit(env, now, who(b), 'member.photo', m.id, 'Photo removed')
      ]);
      return reply({ ok: true });
    }

    if (parts.length === 2 && method === 'PUT') {
      const b = await readJson(req);
      const fields = pickFields(b);
      if ('staff_notes' in b) fields.staff_notes = str(b.staff_notes, 4000);
      if ('status' in b && b.status !== m.status) { if (!master) return masterOnly(); if (!STATUSES.includes(b.status)) return bad(reply, 'Unknown status.'); fields.status = b.status; }
      const keys = Object.keys(fields);
      if (!keys.length) return bad(reply, 'Nothing to update.');
      const changed = keys.filter((k) => fields[k] !== m[k]);
      await env.DB.batch([
        env.DB.prepare(`UPDATE members SET ${keys.map((k) => k + '=?').join(',')},updated_at=? WHERE id=?`).bind(...keys.map((k) => fields[k]), now, m.id),
        audit(env, now, who(b), 'member.update', m.id, changed.map((k) => k === 'nickname' ? `nickname (${m.nickname || '—'} → ${fields.nickname || '—'})` : k).join(', ')),
        ...await cageRename(env, m, fields, now, who(b))
      ]);
      return reply({ ok: true });
    }

    if (parts[2] === 'group' && method === 'POST') {
      // Master: changes the group now. Manager: asks the master, who approves or rejects (Members → group requests).
      // A change always takes the player's whole history along: all past hours and rewards count for the new group.
      if (!manager) return managerOnly();
      const b = await readJson(req, 5000);
      const groupId = b.group_id ? str(b.group_id, 30) : null;
      if (groupId && (!groups.has(groupId) || groups.get(groupId).active === 0)) return bad(reply, 'Unknown group.');
      if (!who(b)) return bad(reply, 'Staff name is required.');
      if (groupId === m.group_id) return reply({ ok: true, unchanged: true });
      const note = str(b.note, 200);
      if (!master) {
        if (!note) return bad(reply, 'Write the reason for the change.');
        const gname = (id) => (id ? (groups.get(id) || {}).name || id : 'No group');
        const summary = `Group ${gname(m.group_id)} → ${gname(groupId)} (all past hours move too)`;
        await env.DB.batch([
          env.DB.prepare("UPDATE change_requests SET status='cancelled',decided_by=?,decided_at=?,decision_note='Replaced by a newer request' WHERE kind='member.group' AND target_id=? AND status='pending'").bind(who(b), now, m.id),
          env.DB.prepare('INSERT INTO change_requests(kind,target_id,payload,reason,summary,member_id,requested_by,requested_at) VALUES(?,?,?,?,?,?,?,?)').bind('member.group', m.id, JSON.stringify({ group_id: groupId }), note, summary, m.id, who(b), now),
          audit(env, now, who(b), 'change.request', m.id, summary + ' · ' + note)
        ]);
        return reply({ ok: true, requested: true });
      }
      await env.DB.batch([...moveGroup(env, now, m, groupId, who(b), note),
        env.DB.prepare("UPDATE change_requests SET status='cancelled',decided_by=?,decided_at=?,decision_note='The master changed the group directly' WHERE kind='member.group' AND target_id=? AND status='pending'").bind(who(b), now, m.id)]);
      return reply({ ok: true, moved_past: true });
    }

    if (parts[2] === 'rewards' && method === 'POST') {
      if (!manager) return bad(reply, CAGE_ONLY, 403);
      const b = await readJson(req, 5000);
      const type = str(b.type, 20);
      const amount = Number(b.amount);
      if (!REWARD_TYPES.includes(type)) return bad(reply, 'Unknown reward type.');
      if (!Number.isSafeInteger(amount) || amount < 0 || amount > 100000000) return bad(reply, 'Amount must be a whole number of pesos.');
      if (!str(b.recorded_by, 60)) return bad(reply, 'Recorded by is required.');
      const date = str(b.date, 10);
      if (date && !isDate(date)) return bad(reply, 'Invalid date.');
      const givenAt = date && date !== localDate(now) ? dayStart(date) + 12 * 3600 : now;
      if (givenAt > now + DAY) return bad(reply, 'Date is in the future.');
      const groupId = await groupAt(env, m.id, givenAt);
      const approver = str(b.approved_by, 60) || who(b);
      await env.DB.batch([
        env.DB.prepare('INSERT INTO rewards(member_id,group_id,type,detail,amount,given_at,recorded_by,approved_by,approved_at,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)')
          .bind(m.id, groupId, type, str(b.detail, 200), amount, givenAt, str(b.recorded_by, 60), approver, now, now),
        audit(env, now, who(b) || b.recorded_by, 'reward.add', m.id, `${type} ₱${amount} ${str(b.detail, 120)}`)
      ]);
      return reply({ ok: true, approved: true });
    }
  }

  // Rewards page: issue a comp to a member and, when the cage pays it, record it in the cage at the same time.
  if (parts[0] === 'rewards' && parts[1] === 'list' && method === 'GET') {
    const u = new URL(req.url), from = str(u.searchParams.get('from'), 10), to = str(u.searchParams.get('to'), 10);
    if (!isDate(from) || !isDate(to) || from > to) return bad(reply, 'Give from and to dates.');
    const rows = await all(env.DB.prepare(`SELECT rw.id,rw.type,rw.detail,rw.amount,rw.given_at,rw.recorded_by,rw.approved_by,rw.approved_at,rw.voided,rw.void_reason,rw.group_id,m.member_no,m.surname,m.middle_name,m.family_name,m.nickname
      FROM rewards rw JOIN members m ON m.id=rw.member_id WHERE rw.given_at>=? AND rw.given_at<? ORDER BY rw.given_at DESC, rw.id DESC LIMIT 1000`).bind(dayStart(from), dayStart(to) + DAY));
    const cage = await all(env.DB.prepare("SELECT id,data,deleted FROM cage_docs WHERE coll='entries' AND id>='rw-' AND id<'rw.'"));
    const cmap = new Map(cage.map((c) => { const d = JSON.parse(c.data || 'null') || {}; return [c.id, { voided: !!d.voided || !!c.deleted, how: d.compPaid || '' }]; }));
    return reply({ from, to, rewards: rows.map((r) => ({ id: r.id, type: r.type, detail: r.detail, amount: r.amount, given_at: r.given_at, recorded_by: r.recorded_by, approved_by: r.approved_by, approved: !!r.approved_at,
      voided: !!r.voided, void_reason: r.void_reason, group_name: r.group_id ? (groups.get(r.group_id) || { name: r.group_id }).name : null, member_no: r.member_no, name: displayName(r), nickname: r.nickname,
      cage: cmap.get('rw-' + r.id) || null })) });
  }
  if (parts[0] === 'rewards' && parts[1] === 'issue' && method === 'POST') {
    const b = await readJson(req, 5000);
    const m = await memberByNo(env, str(b.member_no, 20));
    if (!m) return bad(reply, 'Member not found. Pick the member from the list.');
    const type = str(b.type, 20), amount = Number(b.amount), sub = str(b.sub, 20), detail = str(b.detail, 180), pay = str(b.pay, 10);
    if (!REWARD_TYPES.includes(type)) return bad(reply, 'Unknown reward type.');
    if (!Number.isSafeInteger(amount) || amount <= 0 || amount > 100000000) return bad(reply, 'Amount must be a whole number of pesos.');
    if (!detail) return bad(reply, 'Write the detail.');
    if (!['', 'cash', 'chips'].includes(pay)) return bad(reply, 'Unknown payment.');
    const date = str(b.date, 10);
    if (date && !isDate(date)) return bad(reply, 'Invalid date.');
    const givenAt = date && date !== localDate(now) ? dayStart(date) + 12 * 3600 : now;
    if (givenAt > now + DAY) return bad(reply, 'Date is in the future.');
    const groupId = await groupAt(env, m.id, givenAt);
    const fullDetail = (sub ? sub + ': ' : '') + detail;
    // At the cage a manager approves by typing their own Admin username + password; a manager account approves by itself.
    let cageApprover = null;
    if (!manager && b.approved_by_name) { cageApprover = await cageSupervisor(env, b.approved_by_name); if (!cageApprover) return bad(reply, 'Choose who approved.', 403); }
    else if (!manager && b.approver_user) { const a = await managerApproval(env, b.approver_user, b.approver_password, now); if (a.error) return bad(reply, a.error, a.status); cageApprover = a.name; }
    const approved = manager || !!cageApprover;
    // Staff give rewards at the Cage with a supervisor's approval. The one record without a listed approver is the one the
    // Cage saves by itself after it paid a rakeback: that still comes in and waits for a manager.
    if (!approved && !(type === 'rakeback' && !pay) && type !== 'tournament_ticket') return bad(reply, CAGE_ONLY, 403);
    const approver = manager ? (str(b.approved_by, 60) || who(b)) : cageApprover || '';
    // Tournament Tickets: each ticket gets a serial number (Admin → Tickets). It must be approved now, since the ticket
    // can be used at once; the amount is the value of one ticket.
    if (type === 'tournament_ticket') {
      if (!approved) return bad(reply, 'A tournament ticket needs a manager to issue or approve it.', 403);
      if (pay) return bad(reply, 'A tournament ticket is not paid in cash or chips.');
      let f; try { f = await ticketFields(env, { ...b, value: amount }, now); } catch (e) { return bad(reply, e.message); }
      // For promotion points: the same as Cage → Redeem (the points are taken; one ticket per redemption).
      if (b.ticket_reason === 'promo') {
        const camp = b.campaign_id ? await promoCampaign(env, b.campaign_id) : null;
        if (!camp) return bad(reply, 'Choose the promotion the points come from.');
        const tickets = [];
        for (let i = 0; i < f.qty; i++) {
          try { const r = await redeemOne(env, now, camp, m, str(b.option, 20), { who: who(b) || 'staff', approver, note: str(b.detail, 100), forTourneyId: f.forTourneyId, forName: f.forName, validTo: b.valid_to || (f.forTourneyId ? f.validTo : '') });
            if (r.ticket) tickets.push({ ...r.ticket, points_left: r.available }); }
          catch (e) { if (e.status) return reply({ error: tickets.length ? `${e.message} (${tickets.length} given before this: ${tickets.map((t) => t.serial).join(', ')})` : e.message, tickets }, e.status); throw e; }
        }
        return reply({ ok: true, approved: true, approved_by: approver, cage: null, tickets });
      }
      const reason = TICKET_REASONS_FREE.includes(b.ticket_reason) ? b.ticket_reason : 'other';
      const tickets = await issueFreeTickets(env, now, { member: m, groupId, qty: f.qty, value: f.value, validTo: f.validTo, onlyFor: f.onlyFor, forTourneyId: f.forTourneyId, forName: f.forName, reason, detail: fullDetail, givenAt, user: who(b) || 'staff', approver });
      return reply({ ok: true, approved: true, approved_by: approver, cage: null, tickets });
    }
    const row = await env.DB.prepare('INSERT INTO rewards(member_id,group_id,type,detail,amount,given_at,recorded_by,approved_by,approved_at,created_at) VALUES(?,?,?,?,?,?,?,?,?,?) RETURNING id')
      .bind(m.id, groupId, type, fullDetail, amount, givenAt, who(b) || 'staff', approver, approved ? now : null, now).first();
    const stmts = [audit(env, now, who(b) || 'staff', 'reward.add', m.id, `${type} ₱${amount} ${fullDetail}${pay ? ' · paid by the cage in ' + pay : ''}${cageApprover ? ' · approved at the cage by ' + cageApprover : manager ? '' : ' · waiting for approval'}`)];
    if (pay) {
      // The cage business day turns at noon (Manila).
      const cageDay = date && date !== localDate(now) ? date : localDate(now - 12 * 3600);
      stmts.push(...cagePay(env, now, { id: row.id, type, sub, amount, detail, pay, approver, m, cageDay, user: who(b) || 'staff' }));
    }
    await env.DB.batch(stmts);
    return reply({ ok: true, id: row.id, approved, approved_by: approver || null, cage: pay || null });
  }
  // A reward saved without a payment, but the cage did pay it: add the cage record now (same business day only).
  if (parts[0] === 'rewards' && parts[1] && parts[2] === 'cage' && method === 'POST') {
    const b = await readJson(req, 2000), pay = str(b.pay, 10), id = Number(parts[1]);
    if (!['cash', 'chips'].includes(pay)) return bad(reply, 'Choose cash or chips.');
    const r = await env.DB.prepare('SELECT id,member_id,type,detail,amount,given_at,approved_by,approved_at,voided FROM rewards WHERE id=?').bind(id).first();
    if (!r) return bad(reply, 'Reward not found.', 404);
    if (r.voided) return bad(reply, 'This reward was voided.', 409);
    if (r.type === 'tournament_ticket') return bad(reply, 'A tournament ticket is not paid in cash or chips.');
    if (!r.approved_at) return bad(reply, 'A manager must approve this reward first.', 409);
    if (/ · paid at the cage, approved by /.test(r.detail || '')) return bad(reply, 'The cage already has its own record of this.', 409);
    const cageDay = localDate(now - 12 * 3600);
    if (localDate(r.given_at - 12 * 3600) !== cageDay) return bad(reply, 'This reward is from another business day. Ask Joy to correct it.', 409);
    if (await env.DB.prepare("SELECT 1 x FROM cage_docs WHERE coll='entries' AND id=?").bind('rw-' + id).first()) return bad(reply, 'The cage already has a record of this reward.', 409);
    const m = await env.DB.prepare('SELECT * FROM members WHERE id=?').bind(r.member_id).first();
    await env.DB.batch([audit(env, now, who(b) || 'staff', 'reward.cage', r.member_id, `${r.type} ₱${r.amount} ${r.detail} · paid by the cage in ${pay}, added later`),
      ...cagePay(env, now, { id, type: r.type, amount: r.amount, detail: r.detail, pay, approver: r.approved_by, m, cageDay, user: who(b) || 'staff' })]);
    return reply({ ok: true });
  }
  if (parts[0] === 'rewards' && parts[1] === 'pending' && method === 'GET') {
    const rows = await all(env.DB.prepare(`SELECT rw.id,rw.type,rw.detail,rw.amount,rw.given_at,rw.recorded_by,rw.group_id,m.member_no,m.surname,m.middle_name,m.family_name,m.nickname,m.member_no
      FROM rewards rw JOIN members m ON m.id=rw.member_id WHERE rw.voided=0 AND rw.approved_at IS NULL ORDER BY rw.given_at, rw.id LIMIT 300`));
    return reply({ rewards: rows.map((r) => ({ id: r.id, type: r.type, detail: r.detail, amount: r.amount, given_at: r.given_at, recorded_by: r.recorded_by,
      group_name: r.group_id ? (groups.get(r.group_id) || { name: r.group_id }).name : null, member_no: r.member_no, name: displayName(r), nickname: r.nickname })) });
  }
  if (parts[0] === 'rewards' && parts[1] && parts[2] === 'approve' && method === 'POST') {
    if (!manager) return managerOnly();
    const b = await readJson(req, 5000);
    const r = await env.DB.prepare('SELECT id,member_id,type,amount,voided,approved_at FROM rewards WHERE id=?').bind(Number(parts[1])).first();
    if (!r) return bad(reply, 'Reward not found.', 404);
    if (r.voided) return bad(reply, 'Reward was voided.');
    if (r.approved_at) return reply({ ok: true, unchanged: true });
    await env.DB.batch([
      env.DB.prepare('UPDATE rewards SET approved_by=?,approved_at=? WHERE id=? AND approved_at IS NULL').bind(who(b), now, r.id),
      audit(env, now, who(b), 'reward.approve', r.member_id, `${r.type} ₱${r.amount}`)
    ]);
    return reply({ ok: true });
  }
  if (parts[0] === 'rewards' && parts[1] && parts[2] === 'void' && method === 'POST') {
    if (!master) return masterOnly();
    const b = await readJson(req, 5000);
    const id = Number(parts[1]);
    if (!who(b) || !str(b.reason, 200)) return bad(reply, 'Staff name and reason are required.');
    const r = await env.DB.prepare('SELECT id,member_id,type,amount,voided FROM rewards WHERE id=?').bind(id).first();
    if (!r) return bad(reply, 'Reward not found.', 404);
    if (r.voided) return reply({ ok: true, unchanged: true });
    // A tournament ticket goes with its reward (unless it was already used at a tournament).
    const tk = await env.DB.prepare('SELECT serial,status FROM tickets WHERE reward_id=?').bind(id).first();
    if (tk && tk.status === 'used') return bad(reply, `Ticket ${tk.serial} was already used at a tournament. Cancel that buy-in first.`, 409);
    await env.DB.batch([
      ...(tk && tk.status === 'issued' ? [env.DB.prepare("UPDATE tickets SET status='void',voided_at=?,voided_by=?,void_reason=? WHERE reward_id=? AND status='issued'").bind(now, who(b), 'Reward voided: ' + str(b.reason, 180), id),
        audit(env, now, who(b), 'ticket.void', r.member_id, `${tk.serial} cancelled with its reward: ${str(b.reason, 180)}`)] : []),
      env.DB.prepare('UPDATE rewards SET voided=1,void_reason=? WHERE id=?').bind(str(b.reason, 200), id),
      audit(env, now, who(b), 'reward.void', r.member_id, `${r.type} ₱${r.amount} · ${str(b.reason, 200)}`),
      // a comp the cage paid is voided in the cage too
      env.DB.prepare("UPDATE cage_meta SET rev=rev+1 WHERE id=1"),
      env.DB.prepare("UPDATE cage_docs SET data=json_set(data,'$.voided',json('true'),'$.voidReason',?,'$.voidedBy',?),version=version+1,rev=(SELECT rev FROM cage_meta WHERE id=1),updated=?,updated_by=? WHERE coll='entries' AND id=? AND deleted=0")
        .bind('Reward voided: ' + str(b.reason, 180), who(b), now, who(b), 'rw-' + id)
    ]);
    return reply({ ok: true });
  }

  // ----- PPM sessions that did not match a member -----
  if (parts[0] === 'sessions' && parts[1] === 'unmatched' && method === 'GET') {
    const rows = await all(env.DB.prepare('SELECT member_ref, COUNT(*) sessions, SUM(active_seconds) secs, MIN(start_at) first, MAX(start_at) last FROM play_sessions WHERE member_id IS NULL GROUP BY member_ref ORDER BY last DESC LIMIT 300'));
    // Players still at the table whose name is not a member yet.
    const live = await liveSeats(env);
    const ids = [...new Set(live.flatMap((x) => [x.auto_member, x.link_member]).filter(Boolean))];
    const names = new Map();
    for (const part of chunks(ids, 90)) (await all(env.DB.prepare(`SELECT id,member_no,nickname,surname,middle_name,family_name FROM members WHERE id IN (${marks(part.length)})`).bind(...part))).forEach((m) => names.set(m.id, m));
    const dupsU = await dupNicknames(env);
    const info = (id) => { const m = id ? names.get(id) : null; return m ? { member_no: m.member_no, name: displayName(m) + (m.nickname ? ' “' + nickLabel(m, dupsU) + '”' : '') } : null; };
    // Every player at the table: not matched first, then linked by staff, then matched automatically by number or nickname.
    const rank = (x) => (x.link_member ? 1 : x.auto_member ? 2 : 0);
    const seated = live.map((x) => ({ table: x.table, seat: x.seat, ref: x.ref, status: x.status, started: x.started, active_seconds: x.active_seconds, seat_key: x.key,
      linked: info(x.link_member), auto: info(x.auto_member) }))
      .sort((a, b) => rank(live.find((l) => l.key === a.seat_key)) - rank(live.find((l) => l.key === b.seat_key)) || a.table.localeCompare(b.table) || a.seat - b.seat);
    return reply({ refs: rows, seated });
  }
  if (parts[0] === 'sessions' && parts[1] === 'link-seat' && method === 'POST') {
    const b = await readJson(req, 5000);
    const key = str(b.seat_key, 200), staff = who(b);
    if (!key || !staff) return bad(reply, 'Seat and staff name are required.');
    const m = await memberByNo(env, str(b.member_no, 30));
    if (!m) return bad(reply, 'Member not found.', 404);
    const live = await liveSeats(env);
    const here = live.find((x) => x.key === key);
    if (!here) return bad(reply, 'This player is no longer at the table. Refresh the page.', 409);
    // Guard 1: one person cannot sit in two seats.
    const other = live.find((x) => x.key !== key && x.member_id === m.id);
    if (other) return reply({ error: `${m.member_no} (${displayName(m)}) is already at ${other.table} · S${other.seat} as "${other.ref}". Check the number.`, code: 'already_seated' }, 409);
    // Guard 2: the typed name should look like the member; staff must confirm otherwise.
    if (!b.confirm && !nameFits(here.ref, m)) return reply({ error: `PPM says "${here.ref}" but ${m.member_no} is ${displayName(m)}.`, code: 'name_mismatch', member: { member_no: m.member_no, name: displayName(m) } }, 409);
    await env.DB.batch([
      env.DB.prepare('INSERT OR REPLACE INTO ppm_seat_links(seat_key,member_id,created_at,created_by) VALUES(?,?,?,?)').bind(key, m.id, now, staff),
      audit(env, now, staff, 'sessions.link', m.id, `Seat ${key.split('|').slice(0, 3).join(' · ')}`)
    ]);
    return reply({ ok: true, member_no: m.member_no });
  }
  if (parts[0] === 'sessions' && parts[1] === 'unlink-seat' && method === 'POST') {
    const b = await readJson(req, 2000);
    const key = str(b.seat_key, 200);
    const row = await env.DB.prepare('SELECT member_id FROM ppm_seat_links WHERE seat_key=?').bind(key).first();
    if (!row) return reply({ ok: true, unchanged: true });
    await env.DB.batch([
      env.DB.prepare('DELETE FROM ppm_seat_links WHERE seat_key=?').bind(key),
      audit(env, now, who(b), 'sessions.unlink', row.member_id, `Seat ${key.split('|').slice(0, 3).join(' · ')}`)
    ]);
    return reply({ ok: true });
  }
  // Enter or correct a cash-out later (managers). busted=true means 0.
  if (parts[0] === 'sessions' && /^\d+$/.test(parts[1] || '') && parts[2] === 'cash-out' && method === 'POST') {
    if (!manager) return managerOnly();
    const b = await readJson(req, 2000);
    const row = await env.DB.prepare('SELECT ps.id,ps.member_id,ps.buy_in,ps.play_date,sr.cash_out FROM play_sessions ps LEFT JOIN session_results sr ON sr.session_id=ps.id WHERE ps.id=?').bind(Number(parts[1])).first();
    if (!row) return bad(reply, 'Session not found.', 404);
    if (b.clear) {
      await env.DB.batch([env.DB.prepare('DELETE FROM session_results WHERE session_id=?').bind(row.id), audit(env, now, who(b), 'session.cash_out', row.member_id, `${row.play_date} cleared (was ₱${row.cash_out})`)]);
      return reply({ ok: true });
    }
    const amount = b.busted ? 0 : Number(b.cash_out);
    if (!Number.isSafeInteger(amount) || amount < 0 || amount > 1000000000) return bad(reply, 'Cash-out must be a whole number of pesos.');
    await env.DB.batch([
      env.DB.prepare('INSERT INTO session_results(session_id,cash_out,busted,entered_by,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(session_id) DO UPDATE SET cash_out=excluded.cash_out,busted=excluded.busted,entered_by=excluded.entered_by,updated_at=excluded.updated_at').bind(row.id, amount, b.busted ? 1 : 0, who(b), now),
      audit(env, now, who(b), 'session.cash_out', row.member_id, `${row.play_date} ${row.cash_out == null ? '' : '₱' + row.cash_out + ' → '}₱${amount}${b.busted ? ' (busted)' : ''}`)
    ]);
    return reply({ ok: true });
  }
  // Master: recover finished sessions from a CSV that PPM exported (at Close or Reset). Rows already recorded are left alone.
  // ----- Changes that need the master's approval -----
  // Managers may edit / move / unlink / delete a game session, but only by asking: the change waits, with a reason,
  // until the master approves it. Staff cannot. The master's own changes apply at once.
  const SESSION_ACTIONS = ['edit', 'move', 'unlink', 'delete'];
  if (parts[0] === 'sessions' && /^\d+$/.test(parts[1] || '') && SESSION_ACTIONS.includes(parts[2]) && method === 'POST' && !master) {
    if (!manager) return bad(reply, 'Staff accounts cannot change game records. Ask a manager.', 403);
    const b = await readJson(req, 4000);
    const reason = str(b.reason, 500);
    if (!reason) return bad(reply, 'Write the reason for this change. The master account has to approve it.');
    const row = await env.DB.prepare('SELECT ps.*, sr.cash_out, sr.busted FROM play_sessions ps LEFT JOIN session_results sr ON sr.session_id=ps.id WHERE ps.id=?').bind(Number(parts[1])).first();
    if (!row) return bad(reply, 'Session not found.', 404);
    const open = await env.DB.prepare("SELECT id FROM change_requests WHERE target_id=? AND status='pending' AND kind LIKE 'session.%'").bind(row.id).first();
    if (open) return bad(reply, `This session already has a change waiting for approval (#${open.id}).`, 409);
    const { reason: _r, staff: _s, ...payload } = b;
    const summary = describeSessionChange(parts[2], row, payload);
    const res = await env.DB.prepare('INSERT INTO change_requests(kind,target_id,payload,reason,summary,member_id,requested_by,requested_at) VALUES(?,?,?,?,?,?,?,?) RETURNING id')
      .bind('session.' + parts[2], row.id, JSON.stringify(payload), reason, summary, row.member_id, who(b) || 'manager', now).first();
    await audit(env, now, who(b), 'change.request', row.member_id, `#${res.id} ${summary} · reason: ${reason}`).run();
    return reply({ ok: true, pending: true, request_id: res.id, summary });
  }
  if (parts[0] === 'change-requests' && parts.length === 1 && method === 'GET') {
    if (!manager) return managerOnly();
    const status = ['pending', 'approved', 'rejected', 'cancelled'].includes(url.searchParams.get('status')) ? url.searchParams.get('status') : 'pending';
    const rows = await all(env.DB.prepare(`SELECT c.*, m.member_no, m.nickname FROM change_requests c LEFT JOIN members m ON m.id=c.member_id WHERE c.status=? ORDER BY c.id DESC LIMIT 100`).bind(status));
    return reply({ requests: rows.map(({ payload, ...r }) => r) });
  }
  if (parts[0] === 'change-requests' && /^\d+$/.test(parts[1] || '') && ['approve', 'reject', 'cancel'].includes(parts[2]) && method === 'POST') {
    const b = await readJson(req, 2000);
    const cr = await env.DB.prepare('SELECT * FROM change_requests WHERE id=?').bind(Number(parts[1])).first();
    if (!cr) return bad(reply, 'Request not found.', 404);
    if (cr.status !== 'pending') return bad(reply, `This request was already ${cr.status}.`, 409);
    const note = str(b.note, 500);
    if (parts[2] === 'cancel') {
      if (!manager || (!master && cr.requested_by !== who(b))) return bad(reply, 'Only the person who asked, or the master, can withdraw it.', 403);
      await env.DB.batch([env.DB.prepare("UPDATE change_requests SET status='cancelled',decided_by=?,decided_at=? WHERE id=?").bind(who(b), now, cr.id),
        audit(env, now, who(b), 'change.cancel', cr.member_id, `#${cr.id} withdrawn: ${cr.summary}`)]);
      return reply({ ok: true });
    }
    if (!master) return masterOnly();
    if (parts[2] === 'reject') {
      await env.DB.batch([env.DB.prepare("UPDATE change_requests SET status='rejected',decided_by=?,decided_at=?,decision_note=? WHERE id=?").bind(who(b), now, note, cr.id),
        audit(env, now, who(b), 'change.reject', cr.member_id, `#${cr.id} rejected (asked by ${cr.requested_by}): ${cr.summary}${note ? ' · ' + note : ''}`)]);
      return reply({ ok: true });
    }
    if (cr.kind === 'member.group') {
      const mm = await env.DB.prepare('SELECT * FROM members WHERE id=?').bind(cr.target_id).first();
      const gid = JSON.parse(cr.payload).group_id || null;
      if (!mm) return bad(reply, 'Member not found.', 404);
      if (gid && (!groups.has(gid) || groups.get(gid).active === 0)) return bad(reply, 'That group no longer exists.');
      await env.DB.batch([...moveGroup(env, now, mm, gid, who(b), `asked by ${cr.requested_by}: ${cr.reason}`),
        env.DB.prepare("UPDATE change_requests SET status='approved',decided_by=?,decided_at=?,decision_note=? WHERE id=?").bind(who(b), now, note, cr.id),
        audit(env, now, who(b), 'change.approve', cr.member_id, `#${cr.id} approved (asked by ${cr.requested_by}, reason: ${cr.reason}): ${cr.summary}`)]);
      return reply({ ok: true });
    }
    // Approve: run the requested change exactly as the master would.
    const [, action] = cr.kind.split('.');
    const inner = new Request(`https://internal/sessions/${cr.target_id}/${action}`, { method: 'POST', body: JSON.stringify(JSON.parse(cr.payload)) });
    const result = await handleMembersApi(inner, env, `/sessions/${cr.target_id}/${action}`, now, (data, status = 200) => ({ data, status }), user, 'master');
    if (!result || result.status >= 400) return bad(reply, 'Could not apply: ' + ((result && result.data && result.data.error) || 'unknown error'), (result && result.status) || 400);
    await env.DB.batch([env.DB.prepare("UPDATE change_requests SET status='approved',decided_by=?,decided_at=?,decision_note=? WHERE id=?").bind(who(b), now, note, cr.id),
      audit(env, now, who(b), 'change.approve', cr.member_id, `#${cr.id} approved (asked by ${cr.requested_by}, reason: ${cr.reason}): ${cr.summary}`)]);
    return reply({ ok: true, result: result.data });
  }
  if (parts[0] === 'sessions' && parts[1] === 'import-ppm' && method === 'POST') {
    if (!master) return masterOnly();
    const b = await readJson(req, 1000000);
    const rows = (Array.isArray(b.rows) ? b.rows : []).slice(0, 300);
    const numOr = (v) => { const t = String(v ?? '').replace(/[,\s₱]/g, ''); return t === '' || !Number.isFinite(Number(t)) ? null : Math.round(Number(t)); };
    const byTable = new Map(), keys = [];
    rows.forEach((r) => {
      const name = str(r.table, 10), ref = str(r.member, 60);
      if (!name || !ref || ppmTime(r.start) == null || ppmTime(r.end) == null) return;
      const sess = { seatId: numOr(r.seat) || 0, memberId: ref, startTime: r.start, endTime: r.end, activeSeconds: numOr(r.active) || 0, restSeconds: numOr(r.rest) || 0, buyInAmount: numOr(r.buy_in) ?? undefined };
      const co = numOr(r.cash_out); if (co != null && co >= 0) { sess.cashOutAmount = co; sess.busted = false; }
      if (!byTable.has(name)) byTable.set(name, { id: name, name, gameType: str(b.game_type, 10) || 'NLH', blinds: str(b.blinds, 20), sessions: [] });
      byTable.get(name).sessions.push(sess);
      keys.push({ key: [name, sess.seatId, ref, r.start, r.end].join('|').slice(0, 200), row: { table: name, seat: sess.seatId, member: ref, start: r.start, end: r.end, buy_in: sess.buyInAmount ?? null, cash_out: sess.cashOutAmount ?? null } });
    });
    const status = async () => {
      const out = [];
      for (const k of keys) {
        const got = await env.DB.prepare('SELECT ps.id, m.member_no FROM play_sessions ps LEFT JOIN members m ON m.id=ps.member_id WHERE ps.session_key=?').bind(k.key).first();
        const del = got ? null : await env.DB.prepare('SELECT deleted_by FROM deleted_sessions WHERE session_key=?').bind(k.key).first();
        out.push({ ...k.row, status: got ? 'recorded' : del ? 'deleted' : 'missing', member_no: got ? got.member_no : null, match: got ? null : (await matchRefs(env, [k.row.member]))(k.row.member) });
      }
      for (const o of out) if (o.match) { const m = await env.DB.prepare('SELECT member_no FROM members WHERE id=?').bind(o.match).first(); o.will_go_to = m ? m.member_no : null; delete o.match; } else delete o.match;
      return out;
    };
    if (b.dry_run) return reply({ rows: await status() });
    const before = await status();
    const missing = before.filter((r) => r.status === 'missing').length;
    if (missing) await ingestPpm(env, [...byTable.values()], now);
    const after = await status();
    if (missing) await audit(env, now, who(b), 'session.import', null, `Recovered ${after.filter((r, i) => before[i].status === 'missing' && r.status === 'recorded').length} session(s) from a PPM CSV`).run();
    return reply({ rows: after, imported: after.filter((r, i) => before[i].status === 'missing' && r.status === 'recorded').length });
  }
  // Master: move one finished session to another member (credited to that member's group at the time).
  if (parts[0] === 'sessions' && /^\d+$/.test(parts[1] || '') && parts[2] === 'move' && method === 'POST') {
    if (!master) return masterOnly();
    const b = await readJson(req, 2000);
    const row = await env.DB.prepare('SELECT ps.*, m.member_no old_no FROM play_sessions ps LEFT JOIN members m ON m.id=ps.member_id WHERE ps.id=?').bind(Number(parts[1])).first();
    if (!row) return bad(reply, 'Session not found.', 404);
    const to = await memberByNo(env, b.member_no || '');
    if (!to) return bad(reply, 'Member not found.', 404);
    if (to.id === row.member_id) return reply({ ok: true, unchanged: true });
    const overlap = await env.DB.prepare('SELECT 1 x FROM play_sessions WHERE member_id=? AND id<>? AND start_at<? AND end_at>?').bind(to.id, row.id, row.end_at, row.start_at).first();
    if (overlap && !b.confirm) return reply({ error: `${to.member_no} already has a session at that time.`, code: 'overlap' }, 409);
    await env.DB.batch([
      env.DB.prepare('UPDATE play_sessions SET member_id=?,group_id=? WHERE id=?').bind(to.id, await groupAt(env, to.id, row.start_at), row.id),
      audit(env, now, who(b), 'session.move', to.id, `"${row.member_ref}" ${row.table_name} S${row.seat} ${row.play_date} moved ${row.old_no || 'from Unmatched'} → ${to.member_no}`)
    ]);
    return reply({ ok: true, member_no: to.member_no });
  }
  // Master: correct a finished session's times, play/rest time, buy-in and cash-out.
  if (parts[0] === 'sessions' && /^\d+$/.test(parts[1] || '') && parts[2] === 'edit' && method === 'POST') {
    if (!master) return masterOnly();
    const b = await readJson(req, 4000);
    const row = await env.DB.prepare('SELECT ps.*, sr.cash_out, sr.busted FROM play_sessions ps LEFT JOIN session_results sr ON sr.session_id=ps.id WHERE ps.id=?').bind(Number(parts[1])).first();
    if (!row) return bad(reply, 'Session not found.', 404);
    const int = (v, max) => (v === '' || v == null ? null : Number.isSafeInteger(Number(v)) && Number(v) >= 0 && Number(v) <= max ? Number(v) : NaN);
    const start = int(b.start_at, 4e9), end = int(b.end_at, 4e9), active = int(b.active_seconds, 7 * 86400), rest = int(b.rest_seconds, 7 * 86400), buy = int(b.buy_in, 1e9);
    const busted = !!b.busted, cash = busted ? 0 : int(b.cash_out, 1e9);
    if ([start, end, active, rest, buy, cash].some(Number.isNaN) || start == null || end == null || active == null) return bad(reply, 'Check the numbers: times, play time and amounts must be 0 or more.');
    if (end < start || start > now + 3600) return bad(reply, 'End must be after start, and the session cannot be in the future.');
    if (active + (rest || 0) > end - start + 60) return bad(reply, 'Play time + rest cannot be longer than start → end.');
    const t = (x) => new Date((x + TZ_OFFSET) * 1000).toISOString().slice(0, 16).replace('T', ' ');
    const changes = [];
    if (start !== row.start_at || end !== row.end_at) changes.push(`time ${t(row.start_at)}–${t(row.end_at).slice(11)} → ${t(start)}–${t(end).slice(11)}`);
    if (active !== row.active_seconds) changes.push(`play ${Math.round(row.active_seconds / 60)}m → ${Math.round(active / 60)}m`);
    if ((rest || 0) !== row.rest_seconds) changes.push(`rest ${Math.round(row.rest_seconds / 60)}m → ${Math.round((rest || 0) / 60)}m`);
    if (buy !== row.buy_in) changes.push(`buy-in ${row.buy_in ?? '—'} → ${buy ?? '—'}`);
    if (cash !== (row.cash_out ?? null) || busted !== !!row.busted) changes.push(`cash-out ${row.cash_out ?? '—'}${row.busted ? ' busted' : ''} → ${cash ?? '—'}${busted ? ' busted' : ''}`);
    if (!changes.length) return reply({ ok: true, unchanged: true });
    await env.DB.batch([
      env.DB.prepare('UPDATE play_sessions SET start_at=?,end_at=?,active_seconds=?,rest_seconds=?,buy_in=?,play_date=? WHERE id=?').bind(start, end, active, rest || 0, buy, localDate(start), row.id),
      cash == null ? env.DB.prepare('DELETE FROM session_results WHERE session_id=?').bind(row.id)
        : env.DB.prepare('INSERT INTO session_results(session_id,cash_out,busted,entered_by,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(session_id) DO UPDATE SET cash_out=excluded.cash_out,busted=excluded.busted,entered_by=excluded.entered_by,updated_at=excluded.updated_at').bind(row.id, cash, busted ? 1 : 0, who(b) || 'master', now),
      audit(env, now, who(b), 'session.edit', row.member_id, `"${row.member_ref}" ${row.table_name} S${row.seat} ${row.play_date}: ${changes.join(' · ')}`)
    ]);
    return reply({ ok: true });
  }
  // Undo a wrong link on a finished session (master): it goes back to Unmatched.
  // Master: delete a game session entirely (e.g. recorded on a table opened by mistake). PPM will not add it again.
  if (parts[0] === 'sessions' && /^\d+$/.test(parts[1] || '') && parts[2] === 'delete' && method === 'POST') {
    if (!master) return masterOnly();
    const b = await readJson(req, 2000);
    const row = await env.DB.prepare('SELECT * FROM play_sessions WHERE id=?').bind(Number(parts[1])).first();
    if (!row) return bad(reply, 'Session not found.', 404);
    const t = (x) => new Date((x + TZ_OFFSET) * 1000).toISOString().slice(11, 16);
    const summary = `"${row.member_ref}" · ${row.table_name} S${row.seat} · ${row.play_date} ${t(row.start_at)}–${t(row.end_at)} · buy-in ${row.buy_in ?? '—'}`;
    await env.DB.batch([
      env.DB.prepare('INSERT OR REPLACE INTO deleted_sessions(session_key,summary,deleted_by,deleted_at) VALUES(?,?,?,?)').bind(row.session_key, summary, who(b), now),
      env.DB.prepare('DELETE FROM session_results WHERE session_id=?').bind(row.id),
      env.DB.prepare('DELETE FROM play_sessions WHERE id=?').bind(row.id),
      audit(env, now, who(b), 'session.delete', row.member_id, 'Deleted game session ' + summary)
    ]);
    return reply({ ok: true });
  }
  if (parts[0] === 'sessions' && /^\d+$/.test(parts[1] || '') && parts[2] === 'unlink' && method === 'POST') {
    if (!master) return masterOnly();
    const b = await readJson(req, 2000);
    const row = await env.DB.prepare('SELECT id,member_id,member_ref,play_date FROM play_sessions WHERE id=?').bind(Number(parts[1])).first();
    if (!row || !row.member_id) return reply({ ok: true, unchanged: true });
    await env.DB.batch([
      env.DB.prepare('UPDATE play_sessions SET member_id=NULL,group_id=NULL WHERE id=?').bind(row.id),
      audit(env, now, who(b), 'sessions.unlink', row.member_id, `"${row.member_ref}" · ${row.play_date}`)
    ]);
    return reply({ ok: true });
  }
  if (parts[0] === 'sessions' && parts[1] === 'link' && method === 'POST') {
    const b = await readJson(req, 5000);
    const ref = str(b.member_ref, 60), staff = who(b);
    if (!ref || !staff) return bad(reply, 'PPM name and staff name are required.');
    const m = await memberByNo(env, str(b.member_no, 30));
    if (!m) return bad(reply, 'Member not found.', 404);
    const rows = await all(env.DB.prepare('SELECT id,start_at,end_at FROM play_sessions WHERE member_id IS NULL AND member_ref=?').bind(ref));
    if (!rows.length) return reply({ ok: true, linked: 0 });
    // Guard 1: the member cannot have been playing somewhere else at the same time.
    for (const r of rows) {
      const clash = await env.DB.prepare('SELECT table_name,seat,member_ref,play_date FROM play_sessions WHERE member_id=? AND start_at<? AND end_at>? LIMIT 1').bind(m.id, r.end_at, r.start_at).first();
      if (clash) return reply({ error: `${m.member_no} (${displayName(m)}) was already playing at ${clash.table_name} · S${clash.seat} as "${clash.member_ref}" at that time. Check the number.`, code: 'overlap' }, 409);
    }
    // Guard 2: name check, staff confirm if it does not look like the member.
    if (!b.confirm && !nameFits(ref, m)) return reply({ error: `PPM says "${ref}" but ${m.member_no} is ${displayName(m)}.`, code: 'name_mismatch', member: { member_no: m.member_no, name: displayName(m) } }, 409);
    const history = await all(env.DB.prepare('SELECT member_id,group_id,effective_from FROM member_group_history WHERE member_id=? ORDER BY effective_from, id').bind(m.id));
    const stmts = rows.map((r) => env.DB.prepare('UPDATE play_sessions SET member_id=?,group_id=? WHERE id=? AND member_id IS NULL').bind(m.id, groupAtFrom(history, m.id, r.start_at), r.id));
    stmts.push(audit(env, now, staff, 'sessions.link', m.id, `"${ref}" · ${rows.length} sessions`));
    for (const part of chunks(stmts, 50)) await env.DB.batch(part);
    return reply({ ok: true, linked: rows.length });
  }

  return null;
}
