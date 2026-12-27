// Cage ↔ PPM: buy-ins, add-ons and cash-outs are recorded once, at the cage, and PPM follows.
//   POST /ppm/cage-event  {key, kind:'buyin'|'cashout'|'adjust', member_no, amount}  (adjust: signed change to the buy-in after a cage correction)
//        buy-in of a seated player → add-on on that seat; otherwise → "waiting for a seat".
//        cash-out of a seated player → the seat is left with that cash-out (session written as at Leave).
//   GET  /ppm/waiting     players waiting for a seat (shown in PPM as a pop-up and on the cage desk)
//   POST /ppm/seat        {id, table_id, seat_id} seat a waiting player (PPM or the cage desk)
//   POST /ppm/waiting/:id/cash-out {cancel}  not playing: ask the cage to cash him out (he stays listed until the cage pays)
//   POST /ppm/waiting/:id/remove   take someone off the waiting list (e.g. left without playing)
//   POST /ppm/hold        {table_id, seat_id, amount} PPM "Hold chips": the seat is left (cash-out = the chips), the player waits for a seat
//                         marked HOLD, and the cage gets a chip_hold entry. Cage events: kind 'hold' (same, the cage wrote its entry),
//                         'hold_settle' (the cage cashed out the held chips: off the waiting list). Seating a HOLD player → cage chip_release.
//   POST /ppm/undo-leave  {table_id, member_id, end_time, seat_id?}  Undo a Leave / Busted pressed by mistake (within 30 min):
//                         the session row goes, the player sits back (same start, buy-in, play time; the time since Leave counts as play),
//                         the member-history session is deleted (never re-added). Refused once the cage has cashed him out.
import { ingestPpm, matchRefs, normNo, str, displayName } from './members.mjs';
import { auditStmt } from './audit.mjs';
import { keyOf, samePerson } from './waitguard.mjs';
import { recordTableRuns } from './operation.mjs';

const pad = (n) => String(n).padStart(2, '0');
// PPM stores local wall-clock times (Manila, UTC+8) as "YYYY-MM-DD HH:MM:SS".
export const ppmLocal = (ms) => { const d = new Date(ms + 8 * 3600e3); return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`; };
const hms = (s) => { s = Math.max(0, Math.floor(s)); return `${pad(Math.floor(s / 3600))}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`; };
const activeSecs = (s, now) => s.status === 'seated' && s.lastActiveStart != null ? s.activeSeconds + Math.max(0, Math.floor((now - s.lastActiveStart) / 1000)) : s.activeSeconds;
const restSecs = (s, now) => s.status === 'rest' && s.lastRestStart != null ? s.restSeconds + Math.max(0, Math.floor((now - s.lastRestStart) / 1000)) : s.restSeconds;
const emptySeat = (id) => ({ id, memberId: '', status: 'idle', activeSeconds: 0, restSeconds: 0, lastActiveStart: null, lastRestStart: null, buyInAmount: 0, transferNote: null, sessionStart: null, selectedForBatch: false, cashoutAsked: null });
// An empty seat never keeps the Cash Out Request of the player who left it (Left (no cage) used to leave it on).
export const cleanSeats = (ts) => { for (const t of ts || []) for (const s of t.seats || []) if (s.status === 'idle' && s.cashoutAsked) s.cashoutAsked = null; return ts; };

// The same session row PPM writes at Leave.
function sessionRow(t, s, nowMs, cashOut) {
  const active = activeSecs(s, nowMs), rest = restSecs(s, nowMs);
  return { date: ppmLocal(nowMs).slice(0, 10), tableId: t.id, tableName: t.name, seatId: s.id, memberId: s.memberId, startTime: s.sessionStart, endTime: ppmLocal(nowMs),
    activeSeconds: active, restSeconds: rest, durationHMS: hms(active), buyInDisplay: s.transferNote ? s.transferNote : String(s.buyInAmount), buyInAmount: s.transferNote ? null : s.buyInAmount,
    transferNote: s.transferNote, cashOutAmount: cashOut, busted: cashOut === 0, closedBy: 'cage' };
}

// Safety net for a PPM save: a player who was sitting before (any table, any seat) and is gone afterwards
// without a Leave row (Reset Table, a seat cleared by hand, an old screen overwriting the room) still gets
// a game session, ending now. A later cage cash-out then lands on it (lastSession below).
// Returns tables shaped for ingestPpm, plus who was saved (for the audit log).
export function vanishedSessions(prev, next, nowMs) {
  const keyOf = (ref, start) => `${String(ref || '').trim().toLowerCase()}|${start || ''}`;
  const still = new Set(), rows = new Set(), sameSeat = new Set();
  for (const t of next || []) {
    for (const s of t.seats || []) if (s.status !== 'idle' && s.memberId) { still.add(keyOf(s.memberId, s.sessionStart)); sameSeat.add(`${t.id}|${s.id}|${s.sessionStart}`); } // same seat and start = the name was only corrected
    for (const r of t.sessions || []) if (r && r.memberId) rows.add(keyOf(r.memberId, r.startTime));
  }
  const tables = [], saved = [];
  for (const t of prev || []) {
    const lost = (t.seats || []).filter((s) => s.status !== 'idle' && String(s.memberId || '').trim() && s.sessionStart
      && !still.has(keyOf(s.memberId, s.sessionStart)) && !rows.has(keyOf(s.memberId, s.sessionStart)) && !sameSeat.has(`${t.id}|${s.id}|${s.sessionStart}`));
    if (!lost.length) continue;
    tables.push({ id: t.id, name: t.name, gameType: t.gameType, blinds: t.blinds, seats: [], sessions: lost.map((s) => sessionRow(t, s, nowMs, null)) });
    for (const s of lost) saved.push({ table: t.name || 'T' + t.id, seat: s.id, ref: s.memberId, buy_in: Number(s.buyInAmount) || 0, start: s.sessionStart });
  }
  return { tables, saved };
}

// Change the PPM state on the server, with the same version check and public-room update as a PPM save.
async function changePpm(env, now, user, mutate) {
  for (let attempt = 0; attempt < 8; attempt++) {
    if (attempt) await new Promise((r) => setTimeout(r, 60 + Math.random() * 140 * attempt)); // PPM screens save often: wait a moment and read again
    const row = await env.DB.prepare('SELECT version,data FROM ppm WHERE id=1').first();
    const room = await env.DB.prepare('SELECT version,data FROM room WHERE id=1').first();
    const ts = JSON.parse(row.data);
    const out = await mutate(ts);
    if (!out || !out.changed) return { ...(out || {}), version: row.version, tables: ts };
    const state = JSON.parse(room.data);
    state.occupied = ts.map((t) => t.seats.map((s) => t.isRunning && s.status !== 'idle' ? 1 : 0));
    state.games = ts.map((t) => t.blinds); state.tableTypes = ts.map((t) => t.gameType); state.tableOpen = ts.map((t) => t.isRunning); state.count = '4';
    const res = await env.DB.batch([
      env.DB.prepare('UPDATE ppm SET version=version+1,data=? WHERE id=1 AND version=? AND (SELECT version FROM room WHERE id=1)=?').bind(JSON.stringify(ts), row.version, room.version),
      env.DB.prepare('UPDATE room SET version=version+1,data=? WHERE id=1 AND changes()=1').bind(JSON.stringify(state)),
    ]);
    if (!res[0].meta.changes) continue; // someone saved PPM at the same moment: read again and redo
    let sync = null;
    try { sync = await ingestPpm(env, ts, Math.floor(now)); } catch (e) { try { await auditStmt(env, Math.floor(now), user || 'cage', 'ppm.sync_error', 'Could not copy finished PPM sessions: ' + String(e && e.message || e).slice(0, 200)).run(); } catch {} }
    try { await recordTableRuns(env, ts, Math.floor(now)); } catch {}
    return { ...out, version: row.version + 1, tables: ts, sync };
  }
  throw Object.assign(new Error('PPM is busy. Try again.'), { status: 409 });
}

// Bought in at the cage = he is here: his waiting-list entry changes from "On the way" to waiting in house.
async function arrivedInHouse(env, m, name) {
  const me = keyOf(name, m.member_no);
  for (let i = 0; i < 4; i++) {
    const row = await env.DB.prepare('SELECT version,data FROM room WHERE id=1').first(), state = row && JSON.parse(row.data);
    const mine = ((state && state.queue) || []).filter((q) => q.onWay && samePerson(keyOf(q.name, q.member_no), me));
    if (!mine.length) return false;
    for (const q of mine) delete q.onWay;
    if (await env.DB.prepare('UPDATE room SET version=version+1,data=? WHERE id=1 AND version=? RETURNING version').bind(JSON.stringify(state), row.version).first()) return true;
  }
  return false;
}

// Where is this member seated? (seat refs are member numbers or nicknames typed in PPM)
async function findSeat(env, ts, memberId) {
  const refs = ts.flatMap((t) => t.seats.filter((s) => s.status !== 'idle' && s.memberId).map((s) => s.memberId));
  if (!refs.length) return null;
  const match = await matchRefs(env, refs);
  for (const t of ts) for (const s of t.seats) if (s.status !== 'idle' && s.memberId && match(s.memberId) === memberId) return { t, s };
  return null;
}
const memberRow = (env, no) => env.DB.prepare('SELECT * FROM members WHERE member_no=? COLLATE NOCASE').bind(normNo(no)).first();

export const isPpmLinkPath = (path) => path === '/ppm/waiting' || path === '/ppm/cage-event' || path === '/ppm/seat' || path === '/ppm/hold' || path === '/ppm/undo-leave' || /^\/ppm\/waiting\/\d+\/(remove|cash-out)$/.test(path);

// Cage business day turns at noon (Manila).
const cageDay = (ms) => ppmLocal(ms - 12 * 3600e3).slice(0, 10);
// The cage player for a member number (any player may hold chips since 15 Dec 2026).
async function cagePlayerOf(env, memberNo) {
  const rows = (await env.DB.prepare("SELECT id,data FROM cage_docs WHERE coll='players' AND deleted=0").all()).results || [];
  const want = normNo(memberNo).toLowerCase();
  for (const r of rows) { let d; try { d = JSON.parse(r.data); } catch { continue; } if (d && d.no && normNo(String(d.no)).toLowerCase() === want) return { id: r.id, name: d.name || '', hold: d.hold === true }; }
  return null;
}
const cageEntryStmts = (env, id, data, nowSec, by) => [env.DB.prepare('UPDATE cage_meta SET rev=rev+1 WHERE id=1'),
  env.DB.prepare("INSERT OR IGNORE INTO cage_docs(coll,id,data,deleted,version,rev,updated,updated_by) VALUES('entries',?,?,0,1,(SELECT rev FROM cage_meta WHERE id=1),?,?)").bind(id, JSON.stringify(data), nowSec, by)];
const cageEntry = (nowMs, type, player, amount, summary, by, extra) => ({ type, date: cageDay(nowMs), time: ppmLocal(nowMs).slice(11, 16), createdAt: new Date(nowMs).toISOString(), voided: false,
  player, medium: 'chips', method: null, amount, legs: [], summary, by, ...extra });

// PPM local "YYYY-MM-DD HH:MM:SS" (Manila) → ms.
export const ppmMs = (txt) => { const m = /^(\d{4})-(\d\d)-(\d\d) (\d\d):(\d\d):(\d\d)$/.exec(String(txt || '')); return m ? Date.UTC(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +m[6]) - 8 * 3600e3 : null; };
export const UNDO_LEAVE_MS = 30 * 60e3;
const sessionKey = (t, row) => [t.name || t.id, row.seatId, row.memberId, row.startTime, row.endTime].join('|').slice(0, 200);

// Undo a Leave (or Busted) pressed by mistake: the player is still at the table.
async function undoLeave(env, nowSec, user, b) {
  const nowMs = nowSec * 1000, by = str(user || 'staff', 60);
  const tableId = Number(b.table_id), ref = String(b.member_id || ''), end = String(b.end_time || ''), wantSeat = b.seat_id == null ? null : Number(b.seat_id);
  const pre = JSON.parse((await env.DB.prepare('SELECT data FROM ppm WHERE id=1').first()).data);
  const pt = pre.find((x) => x.id === tableId), prow = pt && (pt.sessions || []).find((x) => x && x.memberId === ref && x.endTime === end);
  if (!prow) return { error: 'This game is no longer in the list (already undone?).', code: 'gone' };
  // Cash-out paid by the cage after the Leave: the money has moved, undo is not possible here.
  const paid = await env.DB.prepare("SELECT sr.entered_by FROM play_sessions ps JOIN session_results sr ON sr.session_id=ps.id WHERE ps.session_key=?").bind(sessionKey(pt, prow)).first();
  if (prow.closedBy === 'cage' || (paid && paid.entered_by === 'cage')) return { error: 'The cage has already cashed this player out (or the chips are on hold). Ask the cage to correct it. 帳房已結帳，請找帳房更正。', code: 'cage' };
  let mid = null; try { mid = (await matchRefs(env, [ref]))(ref); } catch {}
  const out = await changePpm(env, nowMs, user, async (ts) => {
    const t = ts.find((x) => x.id === tableId);
    const i = t ? t.sessions.findIndex((x) => x && x.memberId === ref && x.endTime === end) : -1;
    if (i < 0) return { error: 'This game is no longer in the list (already undone?).', code: 'gone' };
    const row = t.sessions[i], left = ppmMs(row.endTime);
    if (row.closedBy === 'cage') return { error: 'The cage has already cashed this player out. 帳房已結帳。', code: 'cage' };
    if (left == null || nowMs - left > UNDO_LEAVE_MS) return { error: 'Undo is only possible within 30 minutes of leaving. Ask a manager. 只能在下桌 30 分鐘內復原。', code: 'late' };
    if (!t.isRunning) return { error: `${t.name} is not running. Start the table first.`, code: 'stopped' };
    const norm = (v) => String(v || '').trim().toLowerCase();
    const seatedRefs = ts.flatMap((x) => x.seats.filter((s) => s.status !== 'idle' && s.memberId).map((s) => s.memberId));
    const match = mid && seatedRefs.length ? await matchRefs(env, seatedRefs) : null;
    for (const x of ts) for (const s of x.seats) if (s.status !== 'idle' && (norm(s.memberId) === norm(ref) || (match && s.memberId && match(s.memberId) === mid)))
      return { error: `${ref} is already seated at ${x.name} #${s.id}.`, code: 'seated' };
    const seatId = wantSeat || row.seatId, s = t.seats.find((x) => x.id === seatId);
    if (!s) return { error: 'No such seat.', code: 'seat' };
    if (s.status !== 'idle') return { error: `${t.name} seat ${seatId} is taken. Pick a free seat. 原座位已有人，請選空位。`, code: 'seat_taken', seat: seatId };
    t.sessions.splice(i, 1);
    Object.assign(s, { ...emptySeat(seatId), memberId: row.memberId, status: 'seated', activeSeconds: Math.max(0, Math.floor(Number(row.activeSeconds) || 0)), restSeconds: Math.max(0, Math.floor(Number(row.restSeconds) || 0)),
      lastActiveStart: left, buyInAmount: Number.isSafeInteger(row.buyInAmount) ? row.buyInAmount : 0, transferNote: row.transferNote || null, sessionStart: row.startTime, seatedBy: by });
    return { changed: true, row, key: sessionKey(t, row), table: t.name, seat: seatId };
  });
  if (out.error) return out;
  const r = out.row, mins = Math.round((nowMs - ppmMs(r.endTime)) / 60e3);
  const got = await env.DB.prepare('SELECT id,member_id FROM play_sessions WHERE session_key=?').bind(out.key).first();
  const summary = `"${r.memberId}" · ${out.table} S${r.seatId} · ${r.startTime.slice(11, 16)}–${r.endTime.slice(11, 16)} · buy-in ${r.buyInAmount ?? '—'} · undone Leave`;
  await env.DB.batch([
    env.DB.prepare('INSERT OR REPLACE INTO deleted_sessions(session_key,summary,deleted_by,deleted_at) VALUES(?,?,?,?)').bind(out.key, summary, by, nowSec),
    ...(got ? [env.DB.prepare('DELETE FROM session_results WHERE session_id=?').bind(got.id), env.DB.prepare('DELETE FROM play_sessions WHERE id=?').bind(got.id)] : []),
    auditStmt(env, nowSec, by, 'ppm.undo_leave', `Undo ${r.busted ? 'Busted' : 'Leave'}: ${r.memberId} back at ${out.table} #${out.seat}${out.seat !== r.seatId ? ' (left from #' + r.seatId + ')' : ''} · left ${r.endTime.slice(11, 16)}, ${mins} min ago · start ${r.startTime.slice(11, 16)} · buy-in ${r.buyInAmount ?? '—'} · play time continues`, (got && got.member_id) || mid || null),
  ]);
  return { ok: true, table: out.table, seat: out.seat, version: out.version, tables: out.tables };
}

// Stand up with chips on hold: leave the seat (session cash-out = the chips), wait for a seat marked HOLD.
async function holdMember(env, nowSec, user, m, amount, cp, holdEntry, writeCage) {
  const nowMs = nowSec * 1000, name = m.nickname || displayName(m), by = str(user || 'cage', 60);
  const out = await changePpm(env, nowMs, user, async (ts) => {
    const at = await findSeat(env, ts, m.id);
    if (!at) return { changed: false, action: 'not_seated' };
    at.t.sessions = [...(at.t.sessions || []), sessionRow(at.t, at.s, nowMs, amount)];
    const i = at.t.seats.findIndex((x) => x.id === at.s.id); at.t.seats[i] = emptySeat(at.s.id);
    return { changed: true, action: 'left', table: at.t.name, seat: at.s.id };
  });
  // Already waiting with chips on hold (stood up again before sitting): add to the same hold.
  const open = await env.DB.prepare("SELECT h.waiting_id FROM ppm_holds h JOIN ppm_waiting w ON w.id=h.waiting_id WHERE h.member_id=? AND h.release_entry IS NULL AND w.status='waiting'").bind(m.id).first();
  let wid;
  if (open) {
    wid = open.waiting_id;
    await env.DB.batch([env.DB.prepare('UPDATE ppm_waiting SET amount=amount+? WHERE id=?').bind(amount, wid), env.DB.prepare('UPDATE ppm_holds SET amount=amount+? WHERE waiting_id=?').bind(amount, wid)]);
  } else {
    wid = (await env.DB.prepare("INSERT INTO ppm_waiting(member_id,member_no,name,amount,status,created_at,created_by) VALUES(?,?,?,?,'waiting',?,?) RETURNING id").bind(m.id, m.member_no, name, amount, nowSec, by).first()).id;
    await env.DB.prepare('INSERT INTO ppm_holds(waiting_id,member_id,member_no,cage_player,amount,hold_entry,created_at,created_by) VALUES(?,?,?,?,?,?,?,?)').bind(wid, m.id, m.member_no, cp.id, amount, holdEntry, nowSec, by).run();
  }
  const stmts = [auditStmt(env, nowSec, by, 'ppm.hold', `Chips on hold ₱${amount} ${name} #${m.member_no}${out.action === 'left' ? ' · left ' + out.table + ' #' + out.seat : ''} · waiting for a seat (HOLD)`, m.id)];
  if (writeCage) stmts.push(...cageEntryStmts(env, holdEntry, cageEntry(nowMs, 'chip_hold', cp.id, amount,
    `Chips on hold ${amount.toLocaleString('en-US')} · ${cp.name || name} stood up${out.action === 'left' ? ' at ' + out.table + ' seat ' + out.seat : ''} · chips kept in the hold tray (from PPM, no cash)`, by, { holdWaitId: wid, fromPpm: true }), nowSec, by));
  await env.DB.batch(stmts);
  return { action: 'hold', table: out.table, seat: out.seat, waiting_id: wid };
}

export async function handlePpmLink(req, env, path, nowSec, reply, user, role) {
  const nowMs = nowSec * 1000;
  const body = req.method === 'POST' ? await req.json().catch(() => ({})) : null;

  if (path === '/ppm/waiting' && req.method === 'GET') {
    const rows = (await env.DB.prepare("SELECT w.id,w.member_no,w.name,w.amount,w.created_at,w.created_by,m.nationality,m.nickname,h.amount AS hold_amount,o.asked_at AS cashout_at,o.asked_by AS cashout_by FROM ppm_waiting w LEFT JOIN ppm_waiting_out o ON o.waiting_id=w.id LEFT JOIN members m ON m.id=w.member_id LEFT JOIN ppm_holds h ON h.waiting_id=w.id AND h.release_entry IS NULL WHERE w.status='waiting' ORDER BY w.created_at,w.id LIMIT 50").all()).results || [];
    return reply({ waiting: rows });
  }

  if (path === '/ppm/cage-event' && req.method === 'POST') {
    const key = str(body.key, 80), kind = str(body.kind, 12), amount = Number(body.amount);
    if (!key || !['buyin', 'cashout', 'adjust', 'hold', 'hold_settle'].includes(kind) || !Number.isSafeInteger(amount) || (kind !== 'adjust' && amount < 0) || (kind === 'hold' && amount <= 0)) return reply({ error: 'Invalid cage event.' }, 400);
    // Claim the key first, in one step: two copies of the same event arriving together (a resend while the first is still running)
    // cannot both change PPM. The claim is dropped again if this run fails, so a later resend can still do it.
    const claim = await env.DB.prepare("INSERT OR IGNORE INTO ppm_events(key,at,result) VALUES(?,?,'{\"action\":\"working\"}')").bind(key, nowSec).run();
    if (!claim.meta || !claim.meta.changes) {
      const seen = await env.DB.prepare('SELECT result FROM ppm_events WHERE key=?').bind(key).first();
      return reply({ ok: true, repeated: true, result: JSON.parse((seen && seen.result) || '{}') });
    }
    try {
    const m = await memberRow(env, str(body.member_no, 20));
    if (!m) { await env.DB.prepare('UPDATE ppm_events SET result=? WHERE key=?').bind('{"action":"no_member"}', key).run(); return reply({ ok: true, result: { action: 'no_member' } }); } // a name without a member number: PPM is not changed
    const name = m.nickname || displayName(m);
    let result;
    // The member already left the seat (for example a second cash-out, or a correction after Leave):
    // change their last finished game session of the last 12 hours instead.
    const lastSession = async () => env.DB.prepare('SELECT id FROM play_sessions WHERE member_id=? AND end_at>=? ORDER BY end_at DESC LIMIT 1').bind(m.id, nowSec - 12 * 3600).first();
    if (kind === 'hold') {
      const cp = await cagePlayerOf(env, m.member_no);
      result = cp ? await holdMember(env, nowSec, user, m, amount, cp, key, false) : { action: 'no_cage_player' };
    } else if (kind === 'hold_settle') {
      // Settled at the cage (cash or account): the held chips are gone, so he no longer waits for a seat.
      const rows = (await env.DB.prepare('SELECT waiting_id,amount FROM ppm_holds WHERE member_id=? AND release_entry IS NULL').bind(m.id).all()).results || [];
      // Only part settled: the rest stays on hold (smaller waiting amount).
      if (rows.length === 1 && amount > 0 && amount < rows[0].amount) {
        await env.DB.batch([env.DB.prepare('UPDATE ppm_waiting SET amount=MAX(0,amount-?) WHERE id=?').bind(amount, rows[0].waiting_id), env.DB.prepare('UPDATE ppm_holds SET amount=amount-? WHERE waiting_id=?').bind(amount, rows[0].waiting_id)]);
        result = { action: 'hold_part_settled' };
      } else {
      for (const h of rows) await env.DB.batch([env.DB.prepare("UPDATE ppm_waiting SET status='gone',seated_at=?,seated_by=? WHERE id=? AND status='waiting'").bind(nowSec, str(user || 'cage', 60), h.waiting_id),
        env.DB.prepare('UPDATE ppm_holds SET release_entry=? WHERE waiting_id=? AND release_entry IS NULL').bind('settled:' + key, h.waiting_id)]);
      result = { action: rows.length ? 'hold_settled' : 'not_on_hold' };
      }
    } else if (kind === 'adjust') {
      // A cage correction changed a buy-in: change the seat's total (or the waiting amount). Never below 0; the seat is not freed.
      const out = await changePpm(env, nowMs, user, async (ts) => {
        const at = await findSeat(env, ts, m.id);
        if (!at) return { changed: false, action: 'not_seated' };
        at.s.buyInAmount = Math.max(0, (Number(at.s.buyInAmount) || 0) + amount);
        return { changed: true, action: 'adjusted', table: at.t.name, seat: at.s.id };
      });
      if (out.action === 'not_seated') {
        const w = await env.DB.prepare("SELECT id FROM ppm_waiting WHERE member_id=? AND status='waiting'").bind(m.id).first();
        if (w) await env.DB.batch([env.DB.prepare('UPDATE ppm_waiting SET amount=MAX(0,amount+?) WHERE id=?').bind(amount, w.id),
          env.DB.prepare('UPDATE ppm_holds SET amount=MAX(0,amount+?) WHERE waiting_id=? AND release_entry IS NULL').bind(amount, w.id)]);
        // The whole buy-in was removed at the cage (entered by mistake): nothing left to seat.
        if (w) await env.DB.prepare("UPDATE ppm_waiting SET status='gone',seated_at=? WHERE id=? AND amount=0 AND status='waiting' AND id NOT IN (SELECT waiting_id FROM ppm_holds WHERE release_entry IS NULL AND amount>0)").bind(nowSec, w.id).run();
        let ls = null;
        if (!w && (ls = await lastSession())) await env.DB.prepare('UPDATE play_sessions SET buy_in=MAX(0,COALESCE(buy_in,0)+?) WHERE id=?').bind(amount, ls.id).run();
        result = { action: w ? 'adjusted_waiting' : ls ? 'session_updated' : 'not_seated' };
      } else result = { action: 'adjusted', table: out.table, seat: out.seat };
    } else if (kind === 'buyin') {
      const out = await changePpm(env, nowMs, user, async (ts) => {
        const at = await findSeat(env, ts, m.id);
        if (!at) return { changed: false, action: 'waiting' };
        at.s.buyInAmount = (Number(at.s.buyInAmount) || 0) + amount;
        // An add-on after a Cash Out Request means the player keeps playing: cancel the request and restart the clock.
        if (at.s.cashoutAsked) {
          if (at.s.status === 'rest') Object.assign(at.s, { status: 'seated', restSeconds: restSecs(at.s, nowMs), lastRestStart: null, lastActiveStart: nowMs });
          at.s.cashoutAsked = null;
        }
        return { changed: true, action: 'addon', table: at.t.name, seat: at.s.id };
      });
      if (out.action === 'waiting') {
        const w = await env.DB.prepare("SELECT id FROM ppm_waiting WHERE member_id=? AND status='waiting'").bind(m.id).first();
        if (w) await env.DB.batch([env.DB.prepare('UPDATE ppm_waiting SET amount=amount+? WHERE id=?').bind(amount, w.id), env.DB.prepare('DELETE FROM ppm_waiting_out WHERE waiting_id=?').bind(w.id)]); // buys in again = he plays
        else await env.DB.prepare("INSERT INTO ppm_waiting(member_id,member_no,name,amount,status,created_at,created_by) VALUES(?,?,?,?,'waiting',?,?)").bind(m.id, m.member_no, name, amount, nowSec, str(user || 'cage', 60)).run();
        try { if (await arrivedInHouse(env, m, name)) await auditStmt(env, nowSec, user || 'cage', 'wait.arrived', `${name} #${m.member_no} bought in: On the way → waiting in house`, m.id).run(); } catch {} // never blocks the buy-in
        result = { action: 'waiting' };
      } else result = { action: 'addon', table: out.table, seat: out.seat };
    } else {
      const out = await changePpm(env, nowMs, user, async (ts) => {
        const at = await findSeat(env, ts, m.id);
        if (!at) return { changed: false, action: 'not_seated' };
        at.t.sessions = [...(at.t.sessions || []), sessionRow(at.t, at.s, nowMs, amount)];
        const i = at.t.seats.findIndex((x) => x.id === at.s.id); at.t.seats[i] = emptySeat(at.s.id);
        return { changed: true, action: 'left', table: at.t.name, seat: at.s.id };
      });
      // Bought in but never seated, then cashed out: off the waiting list. That money was never on a table, so it does not touch his last game.
      const unplayed = out.action === 'left' ? 0 : Number((await env.DB.prepare("SELECT COALESCE(SUM(w.amount-COALESCE(h.amount,0)),0) n FROM ppm_waiting w LEFT JOIN ppm_holds h ON h.waiting_id=w.id AND h.release_entry IS NULL WHERE w.member_id=? AND w.status='waiting'").bind(m.id).first()).n) || 0;
      const played = Math.max(0, amount - Math.max(0, unplayed));
      await env.DB.prepare("UPDATE ppm_waiting SET status='gone',seated_at=? WHERE member_id=? AND status='waiting' AND id NOT IN (SELECT waiting_id FROM ppm_holds WHERE release_entry IS NULL)").bind(nowSec, m.id).run();
      let ls = null;
      if (out.action !== 'left' && (played > 0 || !unplayed) && (ls = await lastSession())) await env.DB.batch([
        env.DB.prepare("INSERT OR IGNORE INTO session_results(session_id,cash_out,busted,entered_by,updated_at) VALUES(?,0,0,'cage',?)").bind(ls.id, nowSec),
        env.DB.prepare("UPDATE session_results SET cash_out=cash_out+?,busted=0,entered_by='cage',updated_at=? WHERE session_id=?").bind(played, nowSec, ls.id),
      ]);
      result = out.action === 'left' ? { action: 'left', table: out.table, seat: out.seat } : ls ? { action: 'session_updated' } : { action: 'not_seated' };
    }
    await env.DB.batch([
      env.DB.prepare('UPDATE ppm_events SET result=? WHERE key=?').bind(JSON.stringify(result), key),
      env.DB.prepare('DELETE FROM ppm_events WHERE at<?').bind(nowSec - 7 * 86400),
      auditStmt(env, nowSec, user || 'cage', 'ppm.cage', `${kind === 'buyin' ? 'Buy-in' : kind === 'adjust' ? 'Buy-in correction' : kind === 'hold' ? 'Chips on hold' : kind === 'hold_settle' ? 'Held chips settled' : 'Cash-out'} ₱${amount} ${name} #${m.member_no} → ${result.action === 'addon' ? 'add-on at ' + result.table + ' #' + result.seat : result.action === 'left' ? 'left ' + result.table + ' #' + result.seat : result.action === 'waiting' ? 'waiting for a seat' : result.action === 'adjusted' ? 'buy-in total changed at ' + result.table + ' #' + result.seat : result.action === 'adjusted_waiting' ? 'waiting amount changed' : result.action === 'session_updated' ? 'last game session updated' : result.action === 'hold' ? 'waiting for a seat (HOLD)' + (result.table ? ', left ' + result.table + ' #' + result.seat : '') : result.action === 'hold_settled' ? 'off the waiting list' : result.action === 'hold_part_settled' ? 'part settled, the rest still on hold' : 'not seated in PPM'}`, m.id),
    ]);
    return reply({ ok: true, result });
    } catch (e) { await env.DB.prepare("DELETE FROM ppm_events WHERE key=? AND result LIKE '%working%'").bind(key).run().catch(() => {}); throw e; }
  }

  if (path === '/ppm/hold' && req.method === 'POST') {
    const tableId = Number(body.table_id), seatId = Number(body.seat_id), amount = Number(body.amount);
    if (!Number.isSafeInteger(amount) || amount <= 0 || amount > 100000000) return reply({ error: 'Enter the chips on hold (whole pesos).' }, 400);
    const row = await env.DB.prepare('SELECT data FROM ppm WHERE id=1').first();
    const t = JSON.parse(row.data).find((x) => x.id === tableId), s = t && t.seats.find((x) => x.id === seatId);
    if (!s || s.status === 'idle' || !s.memberId) return reply({ error: 'Nobody is in this seat.' }, 409);
    const mid = (await matchRefs(env, [s.memberId]))(s.memberId);
    const m = mid ? await env.DB.prepare('SELECT * FROM members WHERE id=?').bind(mid).first() : null;
    if (!m) return reply({ error: `${s.memberId} is not a member. Type the member number in the seat first.` }, 409);
    let cp = await cagePlayerOf(env, m.member_no);
    if (!cp) { // not in the cage yet: add him as a cage player, so the hold tray has his name
      const id = 'm' + m.id, d = { name: m.nickname || displayName(m), no: m.member_no, nationality: m.nationality || '' };
      await env.DB.batch([env.DB.prepare('UPDATE cage_meta SET rev=rev+1 WHERE id=1'),
        env.DB.prepare("INSERT OR IGNORE INTO cage_docs(coll,id,data,deleted,version,rev,updated,updated_by) VALUES('players',?,?,0,1,(SELECT rev FROM cage_meta WHERE id=1),?,?)").bind(id, JSON.stringify(d), nowSec, user || 'ppm')]);
      cp = { id, name: d.name, hold: false };
    }
    const result = await holdMember(env, nowSec, user, m, amount, cp, 'hold-' + nowSec + '-' + m.id, true);
    const ppm = await env.DB.prepare('SELECT version,data FROM ppm WHERE id=1').first();
    return reply({ ok: true, result, version: ppm.version, tables: JSON.parse(ppm.data) });
  }

  if (path === '/ppm/seat' && req.method === 'POST') {
    const id = Number(body.id), tableId = Number(body.table_id), seatId = Number(body.seat_id);
    const w = await env.DB.prepare('SELECT * FROM ppm_waiting WHERE id=?').bind(id).first();
    if (!w || w.status !== 'waiting') return reply({ error: 'This player is no longer waiting.' }, 409);
    const out = await changePpm(env, nowMs, user, async (ts) => {
      const t = ts.find((x) => x.id === tableId);
      if (!t) return { error: 'No such table.' };
      if (!t.isRunning) return { error: `${t.name} is not running. Start the table in PPM first.` };
      const s = t.seats.find((x) => x.id === seatId);
      if (!s || s.status !== 'idle') return { error: `Seat ${seatId} at ${t.name} is taken.` };
      if (await findSeat(env, ts, w.member_id)) return { error: `${w.name} is already seated.` };
      Object.assign(s, { ...emptySeat(seatId), status: 'seated', memberId: w.member_no, lastActiveStart: nowMs, sessionStart: ppmLocal(nowMs), buyInAmount: w.amount, seatedBy: str(user || '', 60) });
      return { changed: true, table: t.name };
    });
    if (out.error) return reply({ error: out.error }, 409);
    await env.DB.batch([
      env.DB.prepare("UPDATE ppm_waiting SET status='seated',seated_at=?,seated_by=?,table_name=?,seat=? WHERE id=? AND status='waiting'").bind(nowSec, str(user || '', 60), out.table, seatId, id),
      auditStmt(env, nowSec, user || 'staff', 'ppm.seat', `${w.name} #${w.member_no} seated at ${out.table} #${seatId} (buy-in ₱${w.amount} from the cage)`, w.member_id),
    ]);
    await env.DB.prepare('DELETE FROM ppm_waiting_out WHERE waiting_id=?').bind(id).run();
    // Back from hold: the chips leave the hold tray (cage chip_release, written once).
    const h = await env.DB.prepare('SELECT * FROM ppm_holds WHERE waiting_id=? AND release_entry IS NULL').bind(id).first();
    if (h) {
      const by = str(user || 'staff', 60), rid = 'rel-' + id;
      await env.DB.batch([env.DB.prepare('UPDATE ppm_holds SET release_entry=? WHERE waiting_id=? AND release_entry IS NULL').bind(rid, id),
        ...cageEntryStmts(env, rid, cageEntry(nowMs, 'chip_release', h.cage_player, h.amount, `Held chips back ${h.amount.toLocaleString('en-US')} · ${w.name} sat back at ${out.table} seat ${seatId} · from the hold tray (PPM, no cash)`, by, { holdWaitId: id, fromPpm: true }), nowSec, by)]);
    }
    return reply({ ok: true, version: out.version, tables: out.tables });
  }

  if (path === '/ppm/undo-leave' && req.method === 'POST') {
    const r = await undoLeave(env, nowSec, user, body || {});
    return reply(r.error ? { error: r.error, code: r.code } : r, r.error ? 409 : 200);
  }

  const co = /^\/ppm\/waiting\/(\d+)\/cash-out$/.exec(path);
  if (co && req.method === 'POST') {
    const w = await env.DB.prepare('SELECT * FROM ppm_waiting WHERE id=?').bind(Number(co[1])).first();
    if (!w || w.status !== 'waiting') return reply({ error: 'This player is no longer waiting.' }, 409);
    const cancel = !!(body && body.cancel);
    await env.DB.batch([
      cancel ? env.DB.prepare('DELETE FROM ppm_waiting_out WHERE waiting_id=?').bind(w.id)
        : env.DB.prepare('INSERT OR IGNORE INTO ppm_waiting_out(waiting_id,asked_at,asked_by) VALUES(?,?,?)').bind(w.id, nowSec, str(user || '', 60)),
      auditStmt(env, nowSec, user || 'staff', cancel ? 'ppm.not_playing_cancel' : 'ppm.not_playing', `${w.name} #${w.member_no} ${cancel ? 'back on the waiting-for-a-seat list' : `is not playing: cash out ₱${w.amount} at the cage`}`, w.member_id),
    ]);
    return reply({ ok: true });
  }

  const rm = /^\/ppm\/waiting\/(\d+)\/remove$/.exec(path);
  if (rm && req.method === 'POST') {
    const w = await env.DB.prepare('SELECT * FROM ppm_waiting WHERE id=?').bind(Number(rm[1])).first();
    if (!w || w.status !== 'waiting') return reply({ ok: true, unchanged: true });
    if (await env.DB.prepare('SELECT 1 FROM ppm_holds WHERE waiting_id=? AND release_entry IS NULL').bind(w.id).first())
      return reply({ error: `${w.name}'s chips are on hold at the cage. Settle them at the cage (cash out from the hold tray). 籌碼暫存在帳房，請在帳房結算。` }, 409);
    await env.DB.batch([
      env.DB.prepare("UPDATE ppm_waiting SET status='gone',seated_at=?,seated_by=? WHERE id=?").bind(nowSec, str(user || '', 60), w.id),
      auditStmt(env, nowSec, user || 'staff', 'ppm.waiting_removed', `${w.name} #${w.member_no} taken off the waiting-for-a-seat list${body.reason ? ': ' + str(body.reason, 120) : ''}`, w.member_id),
    ]);
    return reply({ ok: true });
  }
  return null;
}
