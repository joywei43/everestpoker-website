// Tournament tickets with a serial number (e.g. 26-12-001-A).
// A ticket is a bearer ticket: whoever hands it in at the cage may use it (認票不認人). The member it was issued to is
// kept for tracking only. Every ticket records why it was given (prize, promotion, presale, …), who gave it and who approved.
//
// Money (rules from the owner, Dec 2026):
//   - Presale (paid): the cash goes into the cash float but is not income; it is owed to whoever holds the ticket.
//     No refunds. When used, the fee part counts as registration fee (70% kept) on that day.
//   - Free tickets (compensation, marketing, leaderboard, promotion points): the cost is the ticket value, booked in the
//     member's Rewards when the ticket is issued.
//   - Prize tickets: paid out of a tournament's prize pool on the tournament day (no separate cost).
//   - Expired and never used: a free ticket's Rewards cost is taken back (voided); for a presale or prize ticket the house
//     keeps the money (booked as "Tournament tickets expired (kept)").
//   - Used at a buy-in / re-entry / add-on: the prize pool part moves from the cash float into the tournament cash.
//
// Staff:
//   GET  /tickets?status=&reason=&from=&to=&q=     list + outstanding totals
//   GET  /tickets/<serial>                           one ticket
//   POST /tickets/issue                              {reason, value, qty, only_for, valid_to, member_no?, holder?, note, approved_by}
//   POST /tickets/<serial>/void                      {reason, approved_by}
//   POST /tickets/<serial>/edit                      {valid_to?, only_for?}   (manager)
import { str, displayName, normNo } from './members.mjs';
import { auditStmt } from './audit.mjs';
import { cageSupervisor } from './cardauth.mjs';

export const REASONS = {
  presale: 'Presale (paid)', prize: 'Tournament prize', promo: 'Promotion points', leaderboard: 'Leaderboard',
  compensation: 'Compensation', marketing: 'Marketing / giveaway', other: 'Other',
};
// Issued by hand at the cage (prize tickets come from the tournament, promotion tickets from Redeem).
const HAND_REASONS = ['presale', 'leaderboard', 'compensation', 'marketing', 'other'];
const FREE = (reason) => reason !== 'presale' && reason !== 'prize';
export const DEFAULT_DAYS = 90;
const LETTERS = 'ACDEFGHJKMNPQRTUVWXY'; // no B, I, L, O, S, Z: never mistaken for a digit when written by hand
const all = async (s) => (await s.all()).results || [];
const err = (message, status = 400) => Object.assign(new Error(message), { status });
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const peso = (n) => '₱' + Math.round(Number(n) || 0).toLocaleString('en-US');

// Cage business day: Manila time, the day changes at 12:00 noon (same rule as the cage page).
export function cageDay(now) {
  const d = new Date((now + 8 * 3600) * 1000);
  if (d.getUTCHours() < 12) d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}
export const addDays = (day, n) => new Date(Date.parse(day + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
const manilaTime = (now) => new Date((now + 8 * 3600) * 1000).toISOString().slice(11, 16);

// '26-12-001-a', '2612001A', ' 26 12 001 A ' → '26-12-001-A'; '' when it is not a serial.
export function normSerial(s) {
  const t = String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const m = /^(\d{2})(0[1-9]|1[0-2])(\d{3,4})([A-Z])$/.exec(t);
  return m ? `${m[1]}-${m[2]}-${m[3]}-${m[4]}` : '';
}
const letter = () => LETTERS[crypto.getRandomValues(new Uint8Array(1))[0] % LETTERS.length];
const rand10 = () => Array.from(crypto.getRandomValues(new Uint8Array(10)), (b) => 'abcdefghijklmnopqrstuvwxyz0123456789'[b % 36]).join('');

// Serials (owner, 19 Dec 2026): YY-MM-NNN-L. YY-MM = the business month it is issued in; NNN = number in that month
// (001, 002, …, starting again every month; a 4th digit after 999); L = one random letter, so a serial cannot be made up
// from the one before it (tickets are bearer tickets). The 'year' column holds the month key 'YY-MM'. Two counters at once
// may pick the same number: the unique index stops the second batch and the caller tries again with the next number.
export async function newSerials(env, now, n) {
  const month = cageDay(now).slice(2, 7); // '26-12'
  const r = await env.DB.prepare('SELECT COALESCE(MAX(seq),0) AS m FROM tickets WHERE year=?').bind(month).first();
  return Array.from({ length: n }, (_, i) => { const seq = Number(r.m) + 1 + i; return { year: month, seq, serial: `${month}-${String(seq).padStart(3, '0')}-${letter()}` }; });
}
export const isSerialClash = (e) => /UNIQUE/i.test(String(e && e.message)) && /tickets/i.test(String(e && e.message));
// rewardFromLast / prizeFromLast: take the id of the row inserted just before it in the same batch (the Rewards record /
// the prize payment).
export function insertTicket(env, now, sn, f) {
  const link = (flag) => (flag ? 'last_insert_rowid()' : '?');
  // Prize tickets: the payout just written for this entry (a place can win several tickets, so not last_insert_rowid()).
  const prizeTx = f.prizeFromLast ? "(SELECT MAX(id) FROM tourney_tx WHERE entry_id=? AND kind='payout')" : '?';
  return env.DB.prepare(`INSERT INTO tickets(serial,year,seq,value,only_for,valid_to,reason,source,member_id,holder,note,issued_at,issued_day,issued_by,approved_by,paid_amount,cage_id,for_tourney_id,reward_id,promo_ledger_id,tourney_id,entry_id,prize_tx_id,status)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,${link(f.rewardFromLast)},?,?,?,${prizeTx},'issued')`)
    .bind(sn.serial, sn.year, sn.seq, f.value, str(f.only_for || '', 80), f.valid_to, f.reason, str(f.source || '', 160), f.member_id || null, str(f.holder || '', 80), str(f.note || '', 200),
      now, cageDay(now), str(f.issued_by || '', 60), str(f.approved_by || '', 60), f.paid_amount || 0, f.cage_id || '', f.for_tourney_id || null,
      ...(f.rewardFromLast ? [] : [f.reward_id || null]), f.promo_ledger_id || null, f.tourney_id || null, f.entry_id || null, f.prizeFromLast ? f.entry_id : f.prize_tx_id || null);
}

// Can this ticket pay this entry? Returns '' when it can, otherwise why not.
// price: the list price of the Buy-in / Re-Entry / Add-on; tname: the tournament's name; day: the cage business day.
export function useProblem(t, { price, tname, day, tid }) {
  if (!t) return 'No ticket with this serial number. Check the number on the ticket.';
  if (t.status === 'used') return `Ticket ${t.serial} was already used${t.used_where ? ' (' + t.used_where + ')' : ''}.`;
  if (t.status === 'void') return `Ticket ${t.serial} was cancelled${t.void_reason ? ': ' + t.void_reason : ''}.`;
  if (t.status === 'expired' || t.valid_to < day) return `Ticket ${t.serial} expired on ${t.valid_to}.`;
  if (t.for_tourney_id && tid && t.for_tourney_id !== tid) return `Ticket ${t.serial} is only for ${t.for_tourney || 'another tournament'}${t.for_day ? ' (' + t.for_day + ')' : ''}.`;
  if (t.only_for && !String(tname || '').toLowerCase().includes(t.only_for.toLowerCase())) return `Ticket ${t.serial} is only for "${t.only_for}" tournaments.`;
  if (t.value < price) return `Ticket ${t.serial} is worth ${peso(t.value)}; this costs ${peso(price)}. A ticket pays the whole price or nothing.`;
  return '';
}

export async function ticketBySerial(env, serial) {
  const s = normSerial(serial);
  if (!s) return null;
  return env.DB.prepare(`SELECT k.*, t.name AS used_tourney, f.name AS for_tourney, f.day AS for_day FROM tickets k LEFT JOIN tourneys t ON t.id=k.used_tourney_id LEFT JOIN tourneys f ON f.id=k.for_tourney_id WHERE k.serial=?`).bind(s).first();
}

// A cage ledger entry (the cage page reads these like its own records).
export function cageEntry(env, now, user, data) {
  const cid = 'tk' + rand10();
  const doc = { date: cageDay(now), time: manilaTime(now), createdAt: new Date(now * 1000).toISOString(), voided: false, player: null, note: '', by: str(user || '', 60), ...data };
  return { cid, stmts: [
    env.DB.prepare('UPDATE cage_meta SET rev=rev+1 WHERE id=1'),
    env.DB.prepare("INSERT INTO cage_docs(coll,id,data,deleted,version,rev,updated,updated_by) VALUES('entries',?,?,0,1,(SELECT rev FROM cage_meta WHERE id=1),?,?)").bind(cid, JSON.stringify(doc), now, str(user || '', 60)),
  ] };
}
function cageVoid(env, now, user, cid, reason) {
  if (!cid) return [];
  return [
    env.DB.prepare('UPDATE cage_meta SET rev=rev+1 WHERE id=1'),
    env.DB.prepare("UPDATE cage_docs SET data=json_set(data,'$.voided',json('true'),'$.voidReason',?,'$.voidedAt',?,'$.voidedBy',?),version=version+1,rev=(SELECT rev FROM cage_meta WHERE id=1),updated=?,updated_by=? WHERE coll='entries' AND id=?")
      .bind(str(reason, 200), new Date(now * 1000).toISOString(), str(user || '', 60), now, str(user || '', 60), cid),
  ];
}

// Tickets past their last valid day (cage business day) and never used become expired. Runs whenever tickets are looked at.
export async function expireTickets(env, now) {
  const day = cageDay(now);
  const rows = await all(env.DB.prepare("SELECT * FROM tickets WHERE status='issued' AND valid_to<? ORDER BY id LIMIT 200").bind(day));
  if (!rows.length) return 0;
  const stmts = [];
  for (const t of rows) {
    stmts.push(env.DB.prepare("UPDATE tickets SET status='expired',expired_at=? WHERE id=? AND status='issued'").bind(now, t.id));
    let what = '';
    if (t.reward_id) {
      stmts.push(env.DB.prepare('UPDATE rewards SET voided=1,void_reason=? WHERE id=? AND voided=0').bind(`Ticket ${t.serial} expired ${t.valid_to}, never used: not a cost`, t.reward_id));
      what = 'Rewards cost taken back';
    } else if (t.reason === 'presale' || t.reason === 'prize') {
      const kept = t.reason === 'presale' ? t.paid_amount : t.value;
      if (kept) {
        const c = cageEntry(env, now, 'system', { type: 'ticket_expire', method: null, medium: null, amount: kept, legs: [], pl: { cat: 'Tournament tickets expired (kept)', v: kept },
          summary: `Ticket ${t.serial} (${REASONS[t.reason]}, ${peso(t.value)}) expired ${t.valid_to}, never used · the house keeps ${peso(kept)}` });
        stmts.push(...c.stmts, env.DB.prepare('UPDATE tickets SET expire_cage_id=? WHERE id=?').bind(c.cid, t.id));
        what = `house keeps ${peso(kept)}`;
      }
    }
    stmts.push(auditStmt(env, now, 'system', 'ticket.expire', `${t.serial} ${peso(t.value)} (${REASONS[t.reason] || t.reason}) expired ${t.valid_to}${what ? ' · ' + what : ''}`, t.member_id));
  }
  await env.DB.batch(stmts);
  return rows.length;
}

/* ---------------- tournament hooks (used by tournament.mjs inside its own batch) ---------------- */
// Statements that mark a ticket used. The first one stops the whole batch if somebody used the ticket a moment ago.
// Put `guard` before the money record, `update` right after it (it takes the money record's id), `after` later.
export function useStmts(env, now, user, t, { tourneyId, memberId, kind }) {
  return {
    guard: env.DB.prepare("SELECT CASE WHEN (SELECT status FROM tickets WHERE id=?)='issued' THEN 1 ELSE json('conflict') END").bind(t.id),
    // update: right after the money record (it takes its id), before anything else is inserted; after: any time later.
    update: env.DB.prepare("UPDATE tickets SET status='used',used_at=?,used_by=?,used_member_id=?,used_tourney_id=?,used_kind=?,used_tx_id=last_insert_rowid() WHERE id=? AND status='issued'")
      .bind(now, str(user || '', 60), memberId || null, tourneyId, str(kind, 80), t.id),
    after: [
      auditStmt(env, now, user || 'staff', 'ticket.use', `${t.serial} ${peso(t.value)} (${REASONS[t.reason] || t.reason}) used · ${str(kind, 80)}`, memberId || null),
      ...(t.promo_ledger_id ? [env.DB.prepare('UPDATE promo_ledger SET used_at=?,used_by=?,used_note=? WHERE id=? AND used_at IS NULL').bind(now, str(user || '', 60), `Ticket ${t.serial} · ${str(kind, 60)}`, t.promo_ledger_id)] : []),
    ],
  };
}
// A ticket buy-in cancelled (or the tournament cancelled): the ticket can be used again.
export function unuseStmts(env, txId) {
  return [
    env.DB.prepare("UPDATE promo_ledger SET used_at=NULL,used_by='',used_note='' WHERE id IN (SELECT promo_ledger_id FROM tickets WHERE used_tx_id=? AND status='used' AND promo_ledger_id IS NOT NULL)").bind(txId),
    env.DB.prepare("UPDATE tickets SET status='issued',used_at=NULL,used_by='',used_member_id=NULL,used_tourney_id=NULL,used_kind='',used_tx_id=NULL WHERE used_tx_id=? AND status='used'").bind(txId),
  ];
}

/* ---------------- free tickets (Rewards and Cage → Tickets) ---------------- */
// Each free ticket = one Rewards record (its cost, approved) + one numbered ticket linked to it, written together.
// o: { member, groupId, qty, value, validTo, onlyFor, reason, note, detail, givenAt, user, approver }
export async function issueFreeTickets(env, now, o) {
  const who = `${o.member.nickname || displayName(o.member)} #${o.member.member_no}`;
  for (let attempt = 0; attempt < 3; attempt++) {
    const stmts = [], sns = await newSerials(env, now, o.qty);
    for (const sn of sns) {
      const detail = str(`${o.detail || REASONS[o.reason] + ': tournament ticket'} · ticket ${sn.serial}${o.forName ? ' for ' + o.forName : o.onlyFor ? ' (only ' + o.onlyFor + ')' : ''}${o.note && !o.detail ? ' · ' + o.note : ''}`, 180);
      stmts.push(env.DB.prepare('INSERT INTO rewards(member_id,group_id,type,detail,amount,given_at,recorded_by,approved_by,approved_at,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)')
        .bind(o.member.id, o.groupId || null, 'tournament_ticket', detail, o.value, o.givenAt || now, str(o.user || 'staff', 60), o.approver, now, now));
      stmts.push(insertTicket(env, now, sn, { value: o.value, only_for: o.onlyFor, for_tourney_id: o.forTourneyId, valid_to: o.validTo, reason: o.reason, source: o.source || '', member_id: o.member.id, note: o.note || o.detail || '',
        issued_by: o.user, approved_by: o.approver, rewardFromLast: true }));
    }
    stmts.push(auditStmt(env, now, o.user || 'staff', 'ticket.issue', `${sns.map((x) => x.serial).join(', ')} · ${peso(o.value)} each · ${REASONS[o.reason]} · ${who} · approved by ${o.approver}${o.note || o.detail ? ' · ' + (o.note || o.detail) : ''}`, o.member.id));
    try { await env.DB.batch(stmts); } catch (e) { if (isSerialClash(e) && attempt < 2) continue; throw e; }
    return sns.map((x) => ({ serial: x.serial, value: o.value, valid_to: o.validTo, only_for: o.onlyFor, for_tourney: o.forName || '' }));
  }
  throw err('Too many tickets issued at once. Try again.', 409);
}
// The ticket fields from a form: value, how many, for which tournament (or any / only for), valid until. Throws a readable error.
// A ticket for one tournament is valid until that tournament's day unless another date is given.
export async function ticketFields(env, b, now, valueKey = 'value') {
  const value = Number(b[valueKey]), qty = Number(b.qty || 1), today = cageDay(now);
  if (!Number.isSafeInteger(value) || value <= 0 || value > 1000000) throw err('Value: a whole number of pesos.');
  if (!Number.isSafeInteger(qty) || qty < 1 || qty > 20) throw err('How many: 1 to 20.');
  let forT = null;
  if (b.for_tourney_id) {
    forT = await env.DB.prepare('SELECT id,name,day,status FROM tourneys WHERE id=?').bind(Number(b.for_tourney_id)).first();
    if (!forT) throw err('That tournament was not found.');
    if (['finished', 'cancelled'].includes(forT.status)) throw err(`${forT.name} is ${forT.status}.`);
  }
  const validTo = str(b.valid_to, 10) || (forT && forT.day >= today ? forT.day : addDays(today, DEFAULT_DAYS));
  if (!DAY_RE.test(validTo) || validTo < today) throw err('Valid until: today or later.');
  return { value, qty, validTo, onlyFor: forT ? '' : str(b.only_for, 80), forTourneyId: forT ? forT.id : null, forName: forT ? `${forT.name} (${forT.day})` : '' };
}
// Tournaments a ticket can be issued for: not finished or cancelled, from today on (and running ones), no Day 2.
async function events(env, today) {
  const rows = await all(env.DB.prepare("SELECT id,name,day,status,config FROM tourneys WHERE status NOT IN ('finished','cancelled') AND (day>=? OR status='running') ORDER BY day, id LIMIT 100").bind(today));
  // Day 2 (and later days) of a multi-day event is never a choice: players get there from a Day 1 flight (owner, 19 Dec 2026).
  return rows.filter((t) => !/\bday\s*[2-9]\b/i.test(t.name)).filter((t) => { try { return !JSON.parse(t.config).test; } catch { return true; } }).map((t) => {
    let price = 0; try { const c = JSON.parse(t.config); price = (Number(c.buyin && c.buyin.contrib) || 0) + (Number(c.buyin && c.buyin.fee) || 0) + (Number(c.bounty && c.bounty.amount) || 0); } catch { /* old config */ }
    return { id: t.id, name: t.name, day: t.day, status: t.status, price };
  });
}

/* ---------------- cage close: tickets of one business day ---------------- */
// Business day D runs from D 12:00 to D+1 12:00 Manila (the cage close). Issued that day (by issue day), used / cancelled /
// expired that day, and what was still owed at the end of the day (issued by then and not yet used, cancelled or expired).
export async function dayReport(env, day) {
  const start = Date.parse(day + 'T12:00:00+08:00') / 1000, end = start + 86400;
  const issued = await all(env.DB.prepare(`${SELECT} WHERE k.issued_day=? ORDER BY k.id`).bind(day));
  const used = await all(env.DB.prepare(`${SELECT} WHERE k.used_at>=? AND k.used_at<? ORDER BY k.used_at`).bind(start, end));
  const voided = await all(env.DB.prepare(`${SELECT} WHERE k.voided_at>=? AND k.voided_at<? ORDER BY k.voided_at`).bind(start, end));
  const expired = await all(env.DB.prepare(`${SELECT} WHERE k.status='expired' AND k.valid_to<? AND k.valid_to>=?`).bind(day, addDays(day, -1)));
  // Owed at the end of the day: issued by then, and not used / cancelled by then, and still valid that day.
  const owed = await all(env.DB.prepare(`SELECT reason, COUNT(*) n, COALESCE(SUM(value),0) value, COALESCE(SUM(paid_amount),0) paid FROM tickets
    WHERE issued_day<=? AND (used_at IS NULL OR used_at>=?) AND (voided_at IS NULL OR voided_at>=?) AND valid_to>=? GROUP BY reason`).bind(day, end, end, day));
  const ever = await env.DB.prepare(`SELECT COUNT(*) n, COALESCE(SUM(value),0) value FROM tickets WHERE issued_day<=? AND (voided_at IS NULL OR voided_at>=?)`).bind(day, end).first();
  const sum = (l) => ({ count: l.length, value: l.reduce((a, t) => a + t.value, 0) });
  const byReason = (l) => Object.values(l.reduce((m, t) => { const x = m[t.reason] || (m[t.reason] = { reason: t.reason, label: REASONS[t.reason] || t.reason, count: 0, value: 0 }); x.count++; x.value += t.value; return m; }, {}));
  return { day, issued: { ...sum(issued.filter((t) => t.status !== 'void' || t.voided_at >= end)), by_reason: byReason(issued), list: issued.map(out) }, used: { ...sum(used), list: used.map(out) },
    voided: { ...sum(voided), list: voided.map(out) }, expired: { ...sum(expired), list: expired.map(out) },
    owed: { count: owed.reduce((a, r) => a + r.n, 0), value: owed.reduce((a, r) => a + r.value, 0), presale_cash: owed.reduce((a, r) => a + r.paid, 0), by_reason: owed.map((r) => ({ reason: r.reason, label: REASONS[r.reason] || r.reason, count: r.n, value: r.value })) },
    issued_to_date: { count: ever.n, value: ever.value } };
}

/* ---------------- API ---------------- */
const isManager = (role) => role === 'admin' || role === 'master';
const out = (t) => ({
  serial: t.serial, value: t.value, reason: t.reason, reason_label: REASONS[t.reason] || t.reason, source: t.source, only_for: t.only_for, for_tourney_id: t.for_tourney_id, for_tourney: t.for_tourney ? `${t.for_tourney} (${t.for_day})` : '', valid_to: t.valid_to,
  status: t.status, note: t.note, issued_at: t.issued_at, issued_day: t.issued_day, issued_by: t.issued_by, approved_by: t.approved_by, paid_amount: t.paid_amount,
  member_no: t.member_no || '', member_name: t.m_nick || (t.member_no ? displayName({ surname: t.m_surname, middle_name: t.m_middle, family_name: t.m_family }) : '') || t.holder || '',
  used_at: t.used_at, used_by: t.used_by, used_kind: t.used_kind, used_tourney: t.used_tourney || '', used_tourney_id: t.used_tourney_id, used_member_no: t.u_no || '', used_member_name: t.u_nick || '',
  voided_at: t.voided_at, voided_by: t.voided_by, void_reason: t.void_reason, expired_at: t.expired_at, tourney_id: t.tourney_id,
});
const SELECT = `SELECT k.*, m.member_no, m.nickname m_nick, m.surname m_surname, m.middle_name m_middle, m.family_name m_family, u.member_no u_no, u.nickname u_nick, t.name used_tourney, f.name for_tourney, f.day for_day
  FROM tickets k LEFT JOIN members m ON m.id=k.member_id LEFT JOIN members u ON u.id=k.used_member_id LEFT JOIN tourneys t ON t.id=k.used_tourney_id LEFT JOIN tourneys f ON f.id=k.for_tourney_id`;

export const TICKET_REASONS_FREE = ['compensation', 'marketing', 'leaderboard', 'other'];
export const isTicketsPath = (p) => p === '/tickets' || p.startsWith('/tickets/');

export async function handleTickets(req, env, path, now, reply, user, role) {
  try { return await route(req, env, path, now, reply, user, role); }
  catch (e) { if (e && e.status) return reply({ error: e.message }, e.status); throw e; }
}
async function body(req) { const t = await req.text(); if (t.length > 20000) throw err('Too large', 413); return t ? JSON.parse(t) : {}; }

async function supervisors(env) {
  try {
    const r = await env.DB.prepare("SELECT data FROM cage_docs WHERE coll='config' AND id='settings' AND deleted=0").first();
    const l = r && JSON.parse(r.data).supervisors;
    if (Array.isArray(l) && l.length) return l.map(String);
  } catch { /* no cage settings yet */ }
  return ['Joy', 'Geraldine', 'Cey', 'Phoebe', 'Wilmer'];
}
async function approverName(env, name) {
  const n = String(name || '').trim().toLowerCase();
  if (!n) return '';
  const own = (await supervisors(env)).find((x) => x.toLowerCase() === n);
  return own || (await cageSupervisor(env, name)) || '';
}

async function route(req, env, path, now, reply, user, role) {
  const parts = path.split('/').filter(Boolean), method = req.method;
  const write = method === 'POST';
  if (write && ['senior', 'dealer'].includes(role)) throw err('This account is read only.', 403);
  await expireTickets(env, now);
  const today = cageDay(now);

  if (parts.length === 1 && method === 'GET') {
    const u = new URL(req.url), q = (k) => str(u.searchParams.get(k) || '', 60);
    const where = [], args = [];
    const status = q('status'), reason = q('reason'), from = q('from'), to = q('to'), text = q('q');
    if (status === 'open') where.push("k.status='issued'"); else if (status) { where.push('k.status=?'); args.push(status); }
    if (reason) { where.push('k.reason=?'); args.push(reason); }
    if (DAY_RE.test(from)) { where.push('k.issued_day>=?'); args.push(from); }
    if (DAY_RE.test(to)) { where.push('k.issued_day<=?'); args.push(to); }
    if (text) { where.push('(k.serial LIKE ? OR m.member_no LIKE ? OR m.nickname LIKE ? OR m.surname LIKE ? OR m.family_name LIKE ? OR k.holder LIKE ? OR k.source LIKE ? OR k.note LIKE ?)'); args.push(...Array(8).fill('%' + text + '%')); }
    const rows = await all(env.DB.prepare(`${SELECT} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY k.id DESC LIMIT 1000`).bind(...args));
    // Outstanding = issued, not used, not expired: what the house still owes in tournament entries.
    const open = await all(env.DB.prepare("SELECT reason, COUNT(*) n, COALESCE(SUM(value),0) value, COALESCE(SUM(paid_amount),0) paid FROM tickets WHERE status='issued' GROUP BY reason"));
    const expiring = (await env.DB.prepare("SELECT COUNT(*) n FROM tickets WHERE status='issued' AND valid_to<=?").bind(addDays(today, 7)).first()).n;
    return reply({ today, events: await events(env, today), reasons: REASONS, hand_reasons: HAND_REASONS, default_days: DEFAULT_DAYS, supervisors: await supervisors(env), can_edit: isManager(role),
      outstanding: { count: open.reduce((a, r) => a + r.n, 0), value: open.reduce((a, r) => a + r.value, 0), presale_cash: open.reduce((a, r) => a + r.paid, 0), expiring_7d: expiring,
        by_reason: open.map((r) => ({ reason: r.reason, label: REASONS[r.reason] || r.reason, count: r.n, value: r.value })) },
      tickets: rows.map(out) });
  }

  if (parts[1] === 'issue' && write) return reply(await issue(env, now, user, role, await body(req)));
  if (parts[1] === 'events' && method === 'GET') return reply({ today, events: await events(env, today) });
  if (parts[1] === 'day' && method === 'GET') {
    const day = str(new URL(req.url).searchParams.get('day') || today, 10);
    if (!DAY_RE.test(day)) throw err('Day like 2026-12-19.');
    return reply(await dayReport(env, day));
  }
  // A member's tickets that can pay in this tournament (the cage picks one at the buy-in instead of typing the serial).
  if (parts[1] === 'for' && method === 'GET') {
    const u = new URL(req.url), tid = Number(u.searchParams.get('tourney')), no = normNo(u.searchParams.get('member_no') || '');
    const t = tid ? await env.DB.prepare('SELECT id,name FROM tourneys WHERE id=?').bind(tid).first() : null;
    if (!t || !no) return reply({ tickets: [] });
    const rows = await all(env.DB.prepare(`${SELECT} WHERE m.member_no=? COLLATE NOCASE AND k.status='issued' AND k.valid_to>=? AND (k.for_tourney_id IS NULL OR k.for_tourney_id=?) ORDER BY (k.for_tourney_id IS NULL), k.valid_to, k.id`).bind(no, today, tid));
    return reply({ tickets: rows.filter((k) => !k.only_for || t.name.toLowerCase().includes(k.only_for.toLowerCase())).map(out) });
  }

  const serial = normSerial(decodeURIComponent(parts[1] || ''));
  if (!serial) throw err('Not found', 404);
  const t = await env.DB.prepare(`${SELECT} WHERE k.serial=?`).bind(serial).first();
  if (!t) throw err(`No ticket ${serial}. Check the number on the ticket.`, 404);

  if (parts.length === 2 && method === 'GET') {
    const log = await all(env.DB.prepare("SELECT at,actor,action,detail FROM audit_log WHERE action LIKE 'ticket.%' AND detail LIKE ? ORDER BY id").bind('%' + serial + '%'));
    // ?tourney=<id>: can it pay in that tournament? (status, date, which tournament; the price is checked by the page per button)
    const tid = Number(new URL(req.url).searchParams.get('tourney')) || 0;
    const tn = tid ? await env.DB.prepare('SELECT name FROM tourneys WHERE id=?').bind(tid).first() : null;
    const problem = tn ? useProblem({ ...t, used_where: t.used_tourney ? `${t.used_tourney}, ${t.used_kind}` : t.used_kind }, { price: 0, tname: tn.name, day: today, tid }) : '';
    return reply({ ticket: out(t), log: tid ? [] : log, today, problem });
  }

  if (parts[2] === 'void' && write) {
    const b = await body(req), reason = str(b.reason, 200);
    if (!reason) throw err('Write why the ticket is cancelled.');
    const by = isManager(role) && !b.approved_by ? str(user || 'manager', 60) : await approverName(env, b.approved_by);
    if (!by) throw err('Choose the supervisor who approved.', 403);
    if (t.status !== 'issued') throw err(`This ticket is ${t.status}: only a ticket not used yet can be cancelled.`, 409);
    if (t.reason === 'promo') throw err('This ticket came from promotion points: cancel it in Redeem → Ledger (the points go back to the player).', 409);
    if (t.reason === 'prize') throw err('This is a tournament prize: cancel the prize payment in the tournament instead.', 409);
    const stmts = [env.DB.prepare("UPDATE tickets SET status='void',voided_at=?,voided_by=?,void_reason=? WHERE id=? AND status='issued'").bind(now, by, reason, t.id)];
    if (t.reward_id) stmts.push(env.DB.prepare('UPDATE rewards SET voided=1,void_reason=? WHERE id=?').bind(`Ticket ${t.serial} cancelled: ${reason}`, t.reward_id));
    // A presale entered by mistake: the cash record is cancelled too (the cage gives the cash back or fixes the record).
    if (t.cage_id) stmts.push(...cageVoid(env, now, user, t.cage_id, `Ticket ${t.serial} cancelled: ${reason} · approved by ${by}`));
    stmts.push(auditStmt(env, now, user || 'staff', 'ticket.void', `${t.serial} ${peso(t.value)} (${REASONS[t.reason]}) cancelled: ${reason} · approved by ${by}`, t.member_id));
    await env.DB.batch(stmts);
    return reply({ ok: true });
  }

  if (parts[2] === 'edit' && write) {
    if (!isManager(role)) throw err('Only a manager can change a ticket.', 403);
    const b = await body(req), set = [], args = [], what = [];
    if (b.valid_to != null) { const v = str(b.valid_to, 10); if (!DAY_RE.test(v)) throw err('Valid until: a date.'); set.push('valid_to=?'); args.push(v); what.push(`valid until ${t.valid_to} → ${v}`); }
    if (b.only_for != null) { const v = str(b.only_for, 80); set.push('only_for=?'); args.push(v); what.push(`only for "${t.only_for}" → "${v}"`); }
    if (!set.length) throw err('Nothing to change.');
    if (t.status === 'expired') throw err('This ticket already expired (its cost was taken back or kept). Issue a new ticket instead.', 409);
    if (t.status !== 'issued') throw err(`This ticket is ${t.status}.`, 409);
    await env.DB.batch([env.DB.prepare(`UPDATE tickets SET ${set.join(',')} WHERE id=?`).bind(...args, t.id),
      auditStmt(env, now, user || 'staff', 'ticket.edit', `${t.serial}: ${what.join(' · ')}`, t.member_id)]);
    return reply({ ok: true });
  }
  return null;
}

async function issue(env, now, user, role, b) {
  const reason = HAND_REASONS.includes(b.reason) ? b.reason : null;
  if (!reason) throw err('Choose why the ticket is given.');
  const { value, qty, validTo, onlyFor, forTourneyId, forName } = await ticketFields(env, b, now);
  const note = str(b.note, 200);
  let member = null;
  if (b.member_no) {
    member = await env.DB.prepare('SELECT * FROM members WHERE member_no=? COLLATE NOCASE').bind(normNo(b.member_no)).first();
    if (!member) throw err('Member not found. Pick the member from the list.');
  }
  const holder = member ? '' : str(b.holder, 80);
  // A free ticket is a cost in the member's Rewards, so it needs a member and a supervisor's OK.
  if (FREE(reason) && !member) throw err('Choose the member the ticket is given to (the cost goes in their Rewards).');
  const approver = role === 'master' ? str(b.approved_by, 60) && await approverName(env, b.approved_by) || str(user || 'owner', 60) : await approverName(env, b.approved_by);
  if (FREE(reason) && !approver) throw err('Choose the supervisor who approved.', 403);
  if (!FREE(reason) && b.approved_by && !approver) throw err('Choose a supervisor from the list.', 403);
  const who = member ? `${member.nickname || displayName(member)} #${member.member_no}` : holder || 'walk-in';
  if (FREE(reason)) {
    const g = await env.DB.prepare('SELECT group_id FROM member_group_history WHERE member_id=? AND effective_from<=? ORDER BY effective_from DESC, id DESC LIMIT 1').bind(member.id, now).first();
    const tickets = await issueFreeTickets(env, now, { member, groupId: g ? g.group_id : member.group_id, qty, value, validTo, onlyFor, forTourneyId, forName, reason, note, user, approver });
    return { ok: true, tickets };
  }
  for (let attempt = 0; attempt < 3; attempt++) {
    const stmts = [], sns = await newSerials(env, now, qty);
    for (const sn of sns) {
      // Presale: the cash goes into the cash float. It is not income: the house owes the holder a tournament entry.
      const c = cageEntry(env, now, user, { type: 'ticket_sale', method: 'cash', medium: 'cash', amount: value, legs: [{ a: 'cf', m: 'cash', v: value }], pl: null, memberNo: member ? member.member_no : '',
        summary: `Tournament ticket ${sn.serial} sold · ${who} · ${peso(value)} cash → cash float (owed until used; no refund)${forName ? ' · for ' + forName : onlyFor ? ' · for ' + onlyFor : ''}${note ? ' · ' + note : ''}` });
      stmts.push(...c.stmts, insertTicket(env, now, sn, { value, only_for: onlyFor, for_tourney_id: forTourneyId, valid_to: validTo, reason, source: 'Sold at the cage', member_id: member ? member.id : null, holder, note,
        issued_by: user, approved_by: approver, paid_amount: value, cage_id: c.cid }));
    }
    stmts.push(auditStmt(env, now, user || 'staff', 'ticket.issue', `${sns.map((x) => x.serial).join(', ')} · ${peso(value)} each · ${REASONS[reason]} · ${who}${approver ? ' · approved by ' + approver : ''}${note ? ' · ' + note : ''}`, member ? member.id : null));
    try { await env.DB.batch(stmts); } catch (e) { if (isSerialClash(e) && attempt < 2) continue; throw e; }
    return { ok: true, tickets: sns.map((x) => ({ serial: x.serial, value, valid_to: validTo, only_for: onlyFor, for_tourney: forName })) };
  }
  throw err('Too many tickets issued at once. Try again.', 409);
}
