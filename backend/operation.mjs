// Daily operation: business day, live tables, hours, visitors, buy-in and cash-out.
// Business day D starts at 12:00 Manila, or earlier if a table opened (or a session started) between 06:00 and 12:00 that day.
// It ends when business day D+1 starts. Sessions belong to the business day in which they started.
import { str, localDate, dayStart, ppmTime, normNo, liveSeatPlayers, liveSeats, displayName } from './members.mjs';
import { keyOf, samePerson, seatedPlayers } from './waitguard.mjs';

const HOUR = 3600, DAY = 86400;
const all = async (stmt) => (await stmt.all()).results || [];
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || '');
const addDays = (d, n) => localDate(dayStart(d) + n * DAY + HOUR);

// Track when each PPM table is running. Called after every PPM save; a run opens when a table starts or resumes
// (at PPM's own start time) and closes at the save that stops or pauses it.
export async function recordTableRuns(env, tables, now) {
  const openRows = await all(env.DB.prepare('SELECT run_key,table_name,game_type,blinds FROM table_runs WHERE closed_at IS NULL'));
  const open = new Map(openRows.map((r) => [r.table_name, r.run_key]));
  const openLevel = new Map(openRows.map((r) => [r.table_name, r.blinds + '|' + r.game_type]));
  const stmts = [];
  for (const t of tables || []) {
    const name = str(t.name || 'T' + t.id, 10);
    const running = t.isRunning === true;
    // Level changed while running: close the run and start a new one, so table hours are split by level.
    if (running && open.has(name) && openLevel.get(name) !== str(t.blinds, 20) + '|' + str(t.gameType, 10)) {
      stmts.push(env.DB.prepare('UPDATE table_runs SET closed_at=? WHERE run_key=? AND closed_at IS NULL').bind(now, open.get(name)));
      stmts.push(env.DB.prepare('INSERT OR IGNORE INTO table_runs(run_key,table_name,opened_at,closed_at,game_type,blinds) VALUES(?,?,?,NULL,?,?)')
        .bind(`${name}|${now}`, name, now, str(t.gameType, 10), str(t.blinds, 20)));
    } else if (running && !open.has(name)) {
      const started = Number.isFinite(t.lastStartTime) ? Math.min(now, Math.floor(t.lastStartTime / 1000)) : now;
      stmts.push(env.DB.prepare('INSERT OR IGNORE INTO table_runs(run_key,table_name,opened_at,closed_at,game_type,blinds) VALUES(?,?,?,NULL,?,?)')
        .bind(`${name}|${started}`, name, started, str(t.gameType, 10), str(t.blinds, 20)));
    } else if (!running && open.has(name)) {
      stmts.push(env.DB.prepare('UPDATE table_runs SET closed_at=? WHERE run_key=? AND closed_at IS NULL').bind(now, open.get(name)));
    }
  }
  if (stmts.length) await env.DB.batch(stmts);
}

// Business day D starts at 12:00, or earlier when tables open fresh that morning (06:00–12:00).
// A game that carries on from the night before belongs to the previous day: D only starts once every
// table has closed (a pause of under an hour counts as the same game) and the next table opens, or at
// noon if the night game ended before then.
const FAR = 4e9, GAP = HOUR;
export function dayOpenFromRuns(d, runs) {
  const base = dayStart(d), six = base + 6 * HOUR, noon = base + 12 * HOUR;
  const end = (r) => (r.closed_at == null ? Infinity : r.closed_at);
  let x = six;
  const carry = runs.filter((r) => r.opened_at < six && end(r) > six);
  if (carry.length) {
    x = Math.max(...carry.map(end));
    for (let guard = 0; guard < 500 && x !== Infinity; guard++) {
      const more = runs.filter((r) => r.opened_at <= x + GAP && end(r) > x);
      if (!more.length) break;
      x = Math.max(...more.map(end));
    }
    if (x === Infinity) return FAR; // still the night game: today has not started yet
  }
  const next = runs.filter((r) => r.opened_at >= x).map((r) => r.opened_at);
  return Math.min(next.length ? Math.min(...next) : FAR, Math.max(x, noon));
}
export async function runsAround(env, fromDay, toDay) {
  const lo = dayStart(fromDay) - DAY, hi = dayStart(toDay) + 2 * DAY;
  return all(env.DB.prepare('SELECT opened_at, closed_at FROM table_runs WHERE opened_at<? AND ifnull(closed_at,9223372036854775807)>?').bind(hi, lo));
}
async function dayOpensAt(env, d) {
  return dayOpenFromRuns(d, await runsAround(env, d, d));
}
export async function businessDay(env, now, wanted) {
  let d = isDate(wanted) ? wanted : localDate(now);
  let start = await dayOpensAt(env, d);
  if (!isDate(wanted) && now < start) { d = addDays(d, -1); start = await dayOpensAt(env, d); }
  const end = await dayOpensAt(env, addDays(d, 1));
  return { day: d, start, end, is_today: now >= start && now < end };
}

// Cage buy-ins and cash-outs of business days (the money in the cage close report), by player.
// Credit / account buy-ins and cash-outs back to an account count too; split out as credit / account.
// onlyDays: just these days (a list), instead of the whole range.
export async function cageMoney(env, fromDay, toDay, onlyDays = null) {
  const players = new Map();
  for (const r of await all(env.DB.prepare("SELECT id,data FROM cage_docs WHERE coll='players'"))) { try { players.set(r.id, JSON.parse(r.data) || {}); } catch {} }
  const rows = await all(onlyDays
    ? env.DB.prepare("SELECT c.data FROM json_each(?) j CROSS JOIN cage_docs c WHERE c.coll='entries' AND c.deleted=0 AND json_extract(c.data,'$.date')=j.value AND json_extract(c.data,'$.type') IN ('buyin','cashout')").bind(JSON.stringify(onlyDays))
    : env.DB.prepare("SELECT data FROM cage_docs WHERE coll='entries' AND deleted=0 AND json_extract(data,'$.date')>=? AND json_extract(data,'$.date')<=? AND json_extract(data,'$.type') IN ('buyin','cashout')").bind(fromDay, toDay));
  const days = {};
  for (const r of rows) {
    let e; try { e = JSON.parse(r.data); } catch { continue; }
    if (!e || e.voided || !Number.isFinite(e.amount)) continue;
    const p = players.get(e.player) || {};
    const no = p.no ? normNo(String(p.no)) : null, member = no && /^EV-\d{6}$/.test(no) ? no : null;
    const key = member ? 'm:' + member : 'r:' + String(p.name || e.player || '').toLowerCase();
    const d = (days[e.date] ||= { buy_in: 0, cash_out: 0, buy_cash: 0, buy_credit: 0, out_cash: 0, out_account: 0, players: new Map() });
    if (!d.players.has(key)) d.players.set(key, { member_no: member, name: p.name || '', buy_in: 0, cash_out: 0, buys: 0, outs: 0, first_at: null, last_at: null });
    const x = d.players.get(key), acct = e.method === 'account', at = Math.floor(Date.parse(e.createdAt) / 1000);
    if (e.type === 'buyin') { x.buy_in += e.amount; x.buys++; d.buy_in += e.amount; // an account buy-in's deposit part is cash; only the rest is credit
      const cr = acct ? (Number.isFinite(e.credit) ? e.credit : e.amount - (Number(e.fromDeposit) || 0)) : 0; d.buy_credit += cr; d.buy_cash += e.amount - cr; }
    else { x.cash_out += e.amount; x.outs++; d.cash_out += e.amount; if (acct) d.out_account += e.amount; else d.out_cash += e.amount; }
    if (Number.isFinite(at)) { x.first_at = x.first_at == null ? at : Math.min(x.first_at, at); x.last_at = Math.max(x.last_at || 0, at); }
  }
  return days;
}

// Win / loss of each member's last visit = the business day of his last finished game (Members list, under "Last play").
// rows: [{ id, member_no, last_play }]. The cage's money for that day, as in Live Operation; PPM's numbers when the cage
// does not tell the whole story (no buy-in there that day, or he left with chips that were not cashed out that day).
// Left out while that visit is not over: at a table, chips on hold, or bought in again and waiting for a seat.
export async function lastWinLoss(env, rows) {
  const out = new Map(), list = rows.filter((r) => r.last_play);
  if (!list.length) return out;
  const games = await all(env.DB.prepare(`SELECT ps.member_id, ps.start_at, ps.end_at, ps.buy_in, sr.cash_out FROM json_each(?) j JOIN play_sessions ps ON ps.member_id=json_extract(j.value,'$[0]') AND ps.start_at>json_extract(j.value,'$[1]')
    LEFT JOIN session_results sr ON sr.session_id=ps.id`).bind(JSON.stringify(list.map((r) => [r.id, r.last_play - 3 * DAY]))));
  if (!games.length) return out;
  const lo = addDays(localDate(Math.min(...games.map((g) => g.start_at))), -1), hi = localDate(Math.max(...list.map((r) => r.last_play)));
  const runs = await runsAround(env, lo, hi), opens = new Map();
  const openOf = (d) => { if (!opens.has(d)) opens.set(d, dayOpenFromRuns(d, runs)); return opens.get(d); };
  const dayOf = (t) => { let d = localDate(t); for (let i = 0; i < 3 && t < openOf(d); i++) d = addDays(d, -1); return d; };
  const byMember = new Map();
  for (const g of games) { if (!byMember.has(g.member_id)) byMember.set(g.member_id, []); byMember.get(g.member_id).push(g); }
  const visits = [];
  for (const r of list) {
    const gs = (byMember.get(r.id) || []).sort((a, b) => a.end_at - b.end_at); if (!gs.length) continue;
    const last = gs[gs.length - 1], day = dayOf(last.start_at);
    visits.push({ r, last, day, games: gs.filter((g) => dayOf(g.start_at) === day) });
  }
  const live = new Map((await liveSeats(env)).filter((x) => x.member_id && x.started != null).map((x) => [x.member_id, x.started]));
  const waits = await all(env.DB.prepare("SELECT w.member_id, w.created_at, h.amount hold_amount FROM ppm_waiting w LEFT JOIN ppm_holds h ON h.waiting_id=w.id AND h.release_entry IS NULL WHERE w.status='waiting'"));
  const days = [...new Set(visits.map((v) => v.day))];
  const cage = await cageMoney(env, null, null, days);
  for (const { r, last, day, games: gs } of visits) {
    if (live.has(r.id) && live.get(r.id) < openOf(addDays(day, 1))) continue;
    if (waits.some((w) => w.member_id === r.id && (w.hold_amount || (w.created_at >= openOf(day) && w.created_at < openOf(addDays(day, 1)))))) continue;
    const c = cage[day] && cage[day].players.get('m:' + r.member_no);
    if (c && c.buy_in > 0 && (c.cash_out > 0 || !(last.cash_out > 0))) out.set(r.id, c.cash_out - c.buy_in);
    else if (last.cash_out != null && last.buy_in != null) out.set(r.id, gs.filter((g) => g.cash_out != null).reduce((s, g) => s + g.cash_out - (g.buy_in || 0), 0));
  }
  return out;
}

// How many are waiting per game: the waiting list, plus players who bought in at the cage and still wait for a seat in PPM.
// Nobody is counted twice: a bought-in player already on the list counts once (and "on the way" becomes waiting in the room).
// Chips on hold count too (he waits for a seat). "Not playing" (waits for his cash-out) does not. A buy-in or hold older than 12 hours does not count.
// A buy-in has no game: his last game of the past 12 hours if it still runs, else a table with an open seat, else the first table.
export async function waitCounts(env, ts, queue, now) {
  const gameOf = (t) => `${t.blinds || ''} ${t.gameType || ''}`.trim(), counts = {};
  const at = (g) => (counts[g] ||= { waiting: 0, on_way: 0 });
  const running = ts.filter((t) => t.isRunning), seated = seatedPlayers(ts);
  const bought = !running.length ? [] : (await all(env.DB.prepare(`SELECT w.member_no, w.name, (SELECT TRIM(ps.blinds||' '||ps.game_type) FROM play_sessions ps WHERE ps.member_id=w.member_id AND ps.end_at>=? ORDER BY ps.end_at DESC LIMIT 1) last_game
    FROM ppm_waiting w WHERE w.status='waiting' AND w.created_at>=? AND w.id NOT IN (SELECT waiting_id FROM ppm_waiting_out)`).bind(now - 12 * HOUR, now - 12 * HOUR)))
    .map((w) => ({ ...keyOf(w.name, w.member_no), last_game: w.last_game })).filter((w) => !seated.some((s) => samePerson(s, w)));
  const listed = new Set();
  for (const q of queue) {
    const k = keyOf(q.name, q.member_no), here = bought.filter((w) => samePerson(k, w));
    here.forEach((w) => listed.add(w));
    if (q.onWay && !here.length) at(q.game).on_way++; else at(q.game).waiting++;
  }
  for (const w of bought) {
    if (listed.has(w)) continue;
    const t = running.find((x) => gameOf(x) === w.last_game) || running.find((x) => (x.seats || []).some((s) => s.status === 'idle')) || running[0];
    at(gameOf(t)).waiting++;
  }
  return (g) => counts[g] || { waiting: 0, on_way: 0 };
}

// Everyone signed in can see the operation report; corrections stay with managers.
export async function handleOperation(req, env, now, reply, role) {
  const url = new URL(req.url);
  const bd = await businessDay(env, now, url.searchParams.get('day'));
  const until = Math.min(now, bd.end);

  // Live tables (only meaningful for today).
  const ppmRow = await env.DB.prepare('SELECT data FROM ppm WHERE id=1').first();
  const room = await env.DB.prepare('SELECT data FROM room WHERE id=1').first();
  const queue = room ? (JSON.parse(room.data).queue || []) : [];
  const waitOf = await waitCounts(env, ppmRow ? JSON.parse(ppmRow.data) : [], queue, now);
  const tables = [];
  let liveBuyIn = 0, livePlayers = 0, liveSeconds = 0, liveRest = 0;
  const liveRefs = new Set();
  for (const t of ppmRow ? JSON.parse(ppmRow.data) : []) {
    const seats = t.seats || [];
    const seated = seats.filter((s) => s.status === 'seated').length, resting = seats.filter((s) => s.status === 'rest').length;
    let elapsed = Math.max(0, Number(t.elapsedSeconds) || 0);
    if (t.isRunning && Number.isFinite(t.lastStartTime)) elapsed += Math.max(0, (Date.now() - t.lastStartTime) / 1000);
    const game = `${t.blinds || ''} ${t.gameType || ''}`.trim();
    const buyIn = seats.filter((s) => s.status !== 'idle').reduce((a, s) => a + (Number.isSafeInteger(s.buyInAmount) ? s.buyInAmount : 0), 0);
    const players = seats.filter((s) => s.status !== 'idle');
    for (const s of players) {
      const raw = str(s.memberId, 60).toLowerCase(), no = normNo(raw).toLowerCase();
      liveRefs.add(/^ev-\d{6}$/.test(no) ? no : raw);
      let a = Math.max(0, Number(s.activeSeconds) || 0);
      if (s.status === 'seated' && s.lastActiveStart) a += Math.max(0, (Date.now() - s.lastActiveStart) / 1000);
      liveSeconds += a;
      liveRest += Math.max(0, Number(s.restSeconds) || 0) + (s.status === 'rest' && s.lastRestStart ? Math.max(0, (Date.now() - s.lastRestStart) / 1000) : 0);
    }
    if (bd.is_today) { liveBuyIn += buyIn; livePlayers += players.length; }
    tables.push({ name: t.name || 'T' + t.id, running: !!t.isRunning, game_type: t.gameType || '', blinds: t.blinds || '', seated, resting, empty: 9 - seated - resting,
      opened_at: t.isRunning && t.openedAt ? ppmTime(t.openedAt) : null, run_seconds: Math.round(elapsed), buy_in_on_table: buyIn, waiting: waitOf(game).waiting, on_way: waitOf(game).on_way });
  }

  // Who is sitting where right now, with their member profile.
  let players = [];
  if (bd.is_today) {
    players = await liveSeatPlayers(env);
    for (const t of tables) t.players = players.filter((p) => p.table === t.name).sort((a, b) => a.seat - b.seat);
  }
  const bbjRow = await env.DB.prepare('SELECT day,main_cents,reserve_cents FROM bbj_daily WHERE day<=? AND (main_cents IS NOT NULL OR reserve_cents IS NOT NULL) ORDER BY day DESC LIMIT 1').bind(bd.day).first();
  const bbj = bbjRow ? { day: bbjRow.day, main: bbjRow.main_cents == null ? null : bbjRow.main_cents / 100, reserve: bbjRow.reserve_cents == null ? null : bbjRow.reserve_cents / 100 } : null;

  // Finished sessions that started in this business day.
  const fin = await env.DB.prepare(`SELECT COUNT(*) sessions, COALESCE(SUM(ps.active_seconds),0) secs, COALESCE(SUM(ps.rest_seconds),0) rest_secs, COALESCE(SUM(ps.buy_in),0) buy_in,
      COUNT(sr.session_id) with_cash_out, COALESCE(SUM(sr.cash_out),0) cash_out, COALESCE(SUM(CASE WHEN sr.session_id IS NULL AND ps.buy_in IS NOT NULL THEN 1 ELSE 0 END),0) missing_cash_out,
      COALESCE(SUM(CASE WHEN sr.session_id IS NULL THEN ps.buy_in ELSE 0 END),0) buy_in_without_cash_out, COALESCE(SUM(sr.busted),0) busted
    FROM play_sessions ps LEFT JOIN session_results sr ON sr.session_id=ps.id WHERE ps.start_at>=? AND ps.start_at<?`).bind(bd.start, bd.end).first();
  const newMembers = await env.DB.prepare('SELECT COUNT(DISTINCT member_id) n FROM play_sessions p WHERE start_at>=? AND start_at<? AND member_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM play_sessions q WHERE q.member_id=p.member_id AND q.start_at<?)').bind(bd.start, bd.end, bd.start).first(); // first game ever today
  if (bd.is_today) { // first game ever still in progress
    const liveIds = [...new Set((await liveSeats(env)).filter((x) => x.member_id && x.started != null && x.started >= bd.start).map((x) => x.member_id))];
    for (const id of liveIds) if (!(await env.DB.prepare('SELECT 1 FROM play_sessions WHERE member_id=? LIMIT 1').bind(id).first())) newMembers.n++;
  }

  // Today's visitors: one row per player, finished sessions plus anyone still at a table.
  const people = new Map();
  const person = (key, base) => { if (!people.has(key)) people.set(key, { ...base, sessions: 0, play_seconds: 0, rest_seconds: 0, buy_in: 0, cash_out: 0, with_cash_out: 0, cash_out_buy_in: 0, busted: 0, missing_cash_out: 0, first_at: null, last_at: null, tables: new Set(), playing_now: null, segments: [] }); return people.get(key); };
  const visRows = await all(env.DB.prepare(`SELECT ps.member_ref, ps.table_name, ps.seat, ps.start_at, ps.end_at, ps.active_seconds, ps.rest_seconds, ps.buy_in, sr.session_id has_result, sr.cash_out, sr.busted, m.member_no, m.nickname, m.surname, m.middle_name, m.family_name, EXISTS(SELECT 1 FROM member_photos ph WHERE ph.member_id=m.id) has_photo
    FROM play_sessions ps LEFT JOIN members m ON m.id=ps.member_id LEFT JOIN session_results sr ON sr.session_id=ps.id WHERE ps.start_at>=? AND ps.start_at<? ORDER BY ps.start_at`).bind(bd.start, bd.end));
  for (const r of visRows) {
    const p = person(r.member_no ? 'm:' + r.member_no : 'r:' + r.member_ref.toLowerCase(), { member_no: r.member_no || null, name: r.member_no ? displayName(r) : r.member_ref, nickname: r.member_no ? r.nickname : '', ref: r.member_ref, has_photo: !!r.has_photo });
    p.sessions++; p.play_seconds += r.active_seconds; p.rest_seconds += r.rest_seconds; p.buy_in += r.buy_in || 0; p.tables.add(r.table_name);
    p.segments.push({ table: r.table_name, seat: r.seat, start: r.start_at, end: r.end_at, active_seconds: r.active_seconds, rest_seconds: r.rest_seconds, buy_in: r.buy_in, cash_out: r.has_result ? r.cash_out : null, busted: !!r.busted });
    if (r.has_result) { p.with_cash_out++; p.cash_out += r.cash_out; p.cash_out_buy_in += r.buy_in || 0; p.busted += r.busted ? 1 : 0; } else if (r.buy_in != null) p.missing_cash_out++;
    p.first_at = p.first_at == null ? r.start_at : Math.min(p.first_at, r.start_at); p.last_at = Math.max(p.last_at || 0, r.end_at);
  }
  for (const x of players) {
    const m = x.member;
    const p = person(m ? 'm:' + m.member_no : 'r:' + x.ref.toLowerCase(), { member_no: m ? m.member_no : null, name: m ? m.name : x.ref, nickname: m ? m.nickname : '', ref: x.ref, has_photo: !!(m && m.has_photo) });
    p.play_seconds += x.active_seconds; p.rest_seconds += x.rest_seconds || 0; p.buy_in += x.buy_in || 0; p.tables.add(x.table);
    p.playing_now = { table: x.table, seat: x.seat, status: x.status, buy_in: x.buy_in, active_seconds: x.active_seconds };
    p.sessions++; p.segments.push({ table: x.table, seat: x.seat, start: x.started, end: null, active_seconds: x.active_seconds, rest_seconds: x.rest_seconds, buy_in: x.buy_in, cash_out: null, live: true });
    if (x.started != null) p.first_at = p.first_at == null ? x.started : Math.min(p.first_at, x.started);
  }
  // Money comes from the cage (the same numbers as the cage close report); PPM gives seats, tables and hours.
  // Anyone with cage buy-ins or cash-outs but no PPM seat today is listed too, marked "not seated in PPM".
  const cm = (await cageMoney(env, bd.day, bd.day))[bd.day] || null;
  if (cm) {
    const missingNos = [...cm.players.entries()].filter(([k, c]) => !people.has(k) && c.member_no).map(([, c]) => c.member_no);
    const byNo = new Map();
    if (missingNos.length) for (const m of await all(env.DB.prepare(`SELECT m.*, EXISTS(SELECT 1 FROM member_photos ph WHERE ph.member_id=m.id) has_photo FROM members m WHERE m.member_no IN (${missingNos.map(() => '?').join(',')})`).bind(...missingNos.slice(0, 90)))) byNo.set(m.member_no, m);
    for (const [key, c] of cm.players) {
      let p = people.get(key);
      if (!p) {
        const m = c.member_no ? byNo.get(c.member_no) : null;
        p = person(key, { member_no: c.member_no || null, name: m ? displayName(m) : c.name, nickname: m ? m.nickname : c.name, ref: c.member_no || c.name, has_photo: !!(m && m.has_photo) });
        p.no_ppm = true; p.first_at = c.first_at; p.last_at = c.last_at;
      }
      p.cage = c;
    }
  }
  // Still in the game though not at a table: chips on hold, or bought in again and waiting for a seat. Never "busted", no W/L yet.
  const inGame = new Map();
  for (const w of await all(env.DB.prepare(`SELECT w.member_no, w.created_at, h.amount hold_amount FROM ppm_waiting w LEFT JOIN ppm_holds h ON h.waiting_id=w.id AND h.release_entry IS NULL
    WHERE w.status='waiting' AND w.created_at<?`).bind(bd.end))) {
    if (w.created_at < bd.start && !(bd.is_today && w.hold_amount)) continue; // an old waiting row says nothing about this day; chips still on hold do
    const key = 'm:' + w.member_no, x = inGame.get(key) || { hold: 0 };
    x.hold += w.hold_amount || 0; inGame.set(key, x);
  }
  const visitorList = [...people.entries()].map(([key, p]) => {
    const waits = p.playing_now ? null : inGame.get(key), stillIn = !!p.playing_now || !!waits;
    // Busted only if the player's last game of the day ended with nothing and he did not buy in again.
    const last = p.segments[p.segments.length - 1];
    p.segments = p.segments.map((g) => ({ ...g, busted: !!g.busted && !stillIn && g === last }));
    p.busted = p.segments.some((g) => g.busted) ? 1 : 0;
    if (waits) { p.on_hold = waits.hold; p.waiting_seat = true; }
    const out = { ...p, tables: [...p.tables].sort(), win_loss: p.with_cash_out ? p.cash_out - p.cash_out_buy_in : null };
    if (!cm) return out;
    out.money_source = 'cage'; out.ppm_buy_in = p.buy_in; out.ppm_cash_out = p.cash_out; delete out.cage;
    if (!p.cage) { out.no_cage = p.buy_in > 0; return out; } // PPM only (e.g. a name the cage does not know): PPM numbers
    // Never at a table: he cannot have lost his chips. Today he is simply not seated yet; on a past day the cage W/L stays, without "Busted".
    const notSeated = !!p.no_ppm && bd.is_today && !p.cage.cash_out && p.cage.buy_in > 0;
    if (notSeated) out.not_seated = true;
    // Bought in, never sat, got the same money back: he did not play. PPM is not missing anything.
    const notPlayed = !!p.no_ppm && !stillIn && p.cage.buy_in > 0 && p.cage.cash_out === p.cage.buy_in;
    if (notPlayed) out.not_played = true;
    const c = p.cage, leftWithChips = !!(last && last.cash_out > 0); // e.g. chips put on hold and carried to the next day
    Object.assign(out, { buy_in: c.buy_in, cash_out: c.cash_out, missing_cash_out: 0, cage_buys: c.buys, cage_outs: c.outs,
      with_cash_out: (stillIn || notSeated) && !c.cash_out ? 0 : 1, busted: !p.no_ppm && !stillIn && !leftWithChips && !c.cash_out && c.buy_in > 0 ? 1 : 0, win_loss: stillIn || notSeated ? null : c.cash_out - c.buy_in });
    return out;
  })
    .sort((a, b) => (b.playing_now ? 1 : 0) - (a.playing_now ? 1 : 0) || (b.play_seconds - a.play_seconds));

  // Table hours: time tables were running inside the business day.
  const runs = await all(env.DB.prepare('SELECT table_name,opened_at,closed_at FROM table_runs WHERE opened_at<? AND ifnull(closed_at,9223372036854775807)>?').bind(bd.end, bd.start));
  let tableSeconds = 0;
  const perTable = {};
  for (const r of runs) {
    const s = Math.max(r.opened_at, bd.start), e = Math.min(r.closed_at == null ? until : r.closed_at, bd.end, until);
    if (e > s) { tableSeconds += e - s; perTable[r.table_name] = (perTable[r.table_name] || 0) + (e - s); }
  }
  const firstOpen = runs.length ? Math.max(bd.start, Math.min(...runs.map((r) => r.opened_at))) : null;
  const lastClose = runs.length && runs.every((r) => r.closed_at != null) ? Math.min(bd.end, Math.max(...runs.map((r) => r.closed_at))) : null;

  return reply({
    day: bd.day, start: bd.start, end: bd.end, is_today: bd.is_today, now, bbj,
    open_tables: tables.filter((t) => t.running).length, tables: bd.is_today ? tables : [],
    operating: { since: firstOpen, until: lastClose, seconds: firstOpen ? Math.max(0, (lastClose || until) - firstOpen) : 0, table_seconds: tableSeconds, per_table: perTable },
    play: { finished_seconds: fin.secs, live_seconds: bd.is_today ? Math.round(liveSeconds) : 0, rest_seconds: fin.rest_secs, live_rest_seconds: bd.is_today ? Math.round(liveRest) : 0, sessions: fin.sessions },
    // One person per member (whatever name PPM used for them), one per unmatched PPM name; the same people as the visitor list.
    visitors: { total: visitorList.length, members: visitorList.filter((p) => p.member_no).length, unmatched: visitorList.filter((p) => !p.member_no).length, at_table_now: bd.is_today ? livePlayers : 0, new_members: newMembers.n },
    money: cm ? { source: 'cage', buy_in_total: cm.buy_in, cash_out: cm.cash_out, buy_cash: cm.buy_cash, buy_credit: cm.buy_credit, out_cash: cm.out_cash, out_account: cm.out_account,
      buy_in_live: visitorList.filter((p) => p.playing_now).reduce((a, p) => a + (p.buy_in || 0), 0), playing: visitorList.filter((p) => p.playing_now).length,
      busted: visitorList.reduce((a, p) => a + (p.busted || 0), 0), not_in_ppm: visitorList.filter((p) => p.no_ppm && !p.not_played).length, not_in_cage: visitorList.filter((p) => p.no_cage).length,
      ppm: { buy_in_total: fin.buy_in + liveBuyIn, cash_out: fin.cash_out } }
      : { source: 'ppm', buy_in_finished: fin.buy_in, buy_in_live: liveBuyIn, buy_in_total: fin.buy_in + liveBuyIn, cash_out: fin.cash_out, sessions_with_cash_out: fin.with_cash_out,
      missing_cash_out: fin.missing_cash_out, buy_in_without_cash_out: fin.buy_in_without_cash_out, busted: fin.busted },
    history: [],
    visitor_list: visitorList
  });
}

// Master: fix table hours. List the table runs of a business day, change their times, or delete a table opened by mistake.
export async function handleTableRuns(req, env, path, now, reply, user, role) {
  if (role !== 'master') return reply({ error: 'Only the master account can do this.' }, 403);
  const method = req.method;
  if (path === '/operation/runs' && method === 'GET') {
    const bd = await businessDay(env, now, new URL(req.url).searchParams.get('day'));
    const runs = await all(env.DB.prepare('SELECT run_key,table_name,opened_at,closed_at,game_type,blinds FROM table_runs WHERE opened_at<? AND ifnull(closed_at,9223372036854775807)>? ORDER BY table_name,opened_at').bind(bd.end, bd.start));
    const ppmRow = await env.DB.prepare('SELECT data FROM ppm WHERE id=1').first();
    const running = new Set((ppmRow ? JSON.parse(ppmRow.data) : []).filter((t) => t.isRunning).map((t) => t.name));
    const out = [];
    for (const r of runs) {
      const end = r.closed_at == null ? now : r.closed_at;
      const n = await env.DB.prepare('SELECT COUNT(*) n FROM play_sessions WHERE table_name=? AND start_at>=? AND start_at<?').bind(r.table_name, r.opened_at, end).first();
      out.push({ ...r, seconds: Math.max(0, end - r.opened_at), sessions: n.n, ppm_running: r.closed_at == null && running.has(r.table_name) });
    }
    return reply({ day: bd.day, start: bd.start, end: bd.end, runs: out });
  }
  if (!['/operation/runs/delete', '/operation/runs/update'].includes(path) || method !== 'POST') return null;
  let b = {}; try { b = await req.json(); } catch { return reply({ error: 'Invalid JSON' }, 400); }
  const run = await env.DB.prepare('SELECT * FROM table_runs WHERE run_key=?').bind(str(b.run_key, 200)).first();
  if (!run) return reply({ error: 'Table run not found.' }, 404);
  const who = str(user || 'master', 60), when = (t) => (t == null ? 'open' : new Date((t + 8 * HOUR) * 1000).toISOString().slice(0, 16).replace('T', ' '));
  const log = (detail) => env.DB.prepare("INSERT INTO audit_log(at,actor,action,member_id,detail) VALUES(?,?,'table.run',NULL,?)").bind(now, who, str(detail, 500));
  if (path === '/operation/runs/delete') {
    if (run.closed_at == null) {
      const ppmRow = await env.DB.prepare('SELECT data FROM ppm WHERE id=1').first();
      const live = (ppmRow ? JSON.parse(ppmRow.data) : []).find((t) => t.name === run.table_name && t.isRunning);
      if (live) return reply({ error: `${run.table_name} is still open in PPM. Close it there first (關桌), then delete this record.`, code: 'still_running' }, 409);
    }
    await env.DB.batch([env.DB.prepare('DELETE FROM table_runs WHERE run_key=?').bind(run.run_key), log(`Deleted ${run.table_name} ${when(run.opened_at)} → ${when(run.closed_at)} (${run.blinds} ${run.game_type})`)]);
    return reply({ ok: true });
  }
  const opened = Number(b.opened_at), closed = b.closed_at == null || b.closed_at === '' ? null : Number(b.closed_at);
  if (!Number.isSafeInteger(opened) || (closed != null && !Number.isSafeInteger(closed))) return reply({ error: 'Bad time.' }, 400);
  if (opened > now || (closed != null && (closed <= opened || closed > now))) return reply({ error: 'Close must be after open, and neither can be in the future.' }, 400);
  if (closed == null && run.closed_at != null) return reply({ error: 'A closed run needs a close time.' }, 400);
  await env.DB.batch([env.DB.prepare('UPDATE table_runs SET opened_at=?,closed_at=? WHERE run_key=?').bind(opened, closed, run.run_key),
    log(`Changed ${run.table_name} ${when(run.opened_at)} → ${when(run.closed_at)} to ${when(opened)} → ${when(closed)}`)]);
  return reply({ ok: true });
}

// Telegram lineup post: open tables with players counted by nationality (from their member profiles). Any staff account.
const DEMONYM = { taiwan: 'Taiwanese', philippines: 'Filipino', 'south korea': 'Korean', korea: 'Korean', japan: 'Japanese', 'hong kong': 'Hong Kong', macau: 'Macanese', china: 'Chinese',
  singapore: 'Singaporean', thailand: 'Thai', indonesia: 'Indonesian', malaysia: 'Malaysian', vietnam: 'Vietnamese', india: 'Indian', 'united states': 'American', usa: 'American',
  canada: 'Canadian', australia: 'Australian', 'united kingdom': 'British', uk: 'British' };
// "(TABLE FULL – …)": players waiting in the room, and players reserved and on the way.
export const fullLine = (waiting, onWay) => `(TABLE FULL${waiting || onWay ? ' – ' + [waiting ? `${waiting} ON THE WAITING LIST` : '', onWay ? `${onWay} RESERVED ON THE WAY` : ''].filter(Boolean).join(' · ') : ' – JOIN THE WAITING LIST'} )`;
// The lineup post as text (same as the console's Telegram post page). Empty when no table is open.
export function lineupText(tables) {
  if (!tables.length) return '';
  const bl = (b) => String(b || '').replace(/\s*\/\s*/g, '-');
  const ordinal = (n) => n + (n % 100 >= 11 && n % 100 <= 13 ? 'TH' : ({ 1: 'ST', 2: 'ND', 3: 'RD' })[n % 10] || 'TH');
  const L = ['🔥 THE ACTION IS ON AT EVEREST POKER! 🃏🔥', 'Check our Latest Update on website:', 'www.everestpokerroom.com/waiting-list', ''];
  const games = [...new Set(tables.map((t) => `${bl(t.blinds)} ${t.game_type}`.trim()))];
  L.push(` ${tables.length} TABLE${tables.length === 1 ? '' : 'S'} ONGOING – ${games.join(' & ')}`, '👥 Current Lineup:');
  for (const t of tables) {
    L.push('', ` TABLE ${t.number} ${bl(t.blinds)} ${t.game_type}`, '');
    for (const n of t.nationalities) L.push(`${n.count} ${n.nationality ? n.nationality + ' ' : 'Other '}${n.count === 1 ? 'Player' : 'Players'}`);
    if (!t.players) L.push('Table just opened — be the first to sit!');
    L.push(t.open_seats ? `(${t.open_seats} SEAT${t.open_seats === 1 ? '' : 'S'} OPEN )` : fullLine(t.waiting, t.on_way));
    if (!t.open_seats && tables.every((x) => !x.open_seats)) L.push(`SEAT OPEN FOR ${ordinal(tables.length + 1)} TABLE`);
  }
  L.push('', '', '🔥 Reserve your seat, players!', 'Come join the action at Everest Poker!🃏♠️♥️♣️');
  return L.join('\n');
}
// Public (no sign-in): what the Telegram bot posts. No names — only counts by nationality.
export async function handleLineupPublic(req, env, now) {
  const fake = { method: 'GET' };
  let data; await handleAnnounce(fake, env, now, (d) => { data = d; return d; }, '', true);
  const text = lineupText(data.tables);
  const url = new URL(req.url);
  if (url.searchParams.get('format') === 'json') return new Response(JSON.stringify({ text, open_tables: data.tables.length, tables: data.tables }), { headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' } });
  return new Response(text, { headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' } });
}
export async function handleAnnounce(req, env, now, reply, user, skipLast = false) {
  // Two places to post: the players' group (every hour) and the subscribed channel (every 30 minutes).
  const TARGETS = { group: 'player group', channel: 'channel' };
  if (req.method === 'POST') {
    let b = {}; try { b = await req.json(); } catch {}
    const target = TARGETS[b.target] ? b.target : 'group';
    await env.DB.prepare("INSERT INTO audit_log(at,actor,action,member_id,detail) VALUES(?,?,'telegram.copy',NULL,?)").bind(now, str(user || 'staff', 60), 'Copied the lineup post for the ' + TARGETS[target]).run();
    return reply({ ok: true });
  }
  const ppmRow = await env.DB.prepare('SELECT data FROM ppm WHERE id=1').first();
  const room = await env.DB.prepare('SELECT data FROM room WHERE id=1').first();
  const queue = room ? (JSON.parse(room.data).queue || []) : [];
  const waitOf = await waitCounts(env, ppmRow ? JSON.parse(ppmRow.data) : [], queue, now);
  const players = await liveSeatPlayers(env);
  const tables = [];
  for (const t of ppmRow ? JSON.parse(ppmRow.data) : []) {
    if (!t.isRunning) continue;
    const name = t.name || 'T' + t.id, here = players.filter((p) => p.table === name);
    const counts = {};
    for (const p of here) {
      const nat = p.member && p.member.nationality ? DEMONYM[p.member.nationality.trim().toLowerCase()] || p.member.nationality.trim() : '';
      counts[nat] = (counts[nat] || 0) + 1;
    }
    const game = `${t.blinds || ''} ${t.gameType || ''}`.trim();
    tables.push({ name, number: name.replace(/^T/i, ''), blinds: t.blinds || '', game_type: t.gameType || '', players: here.length, open_seats: Math.max(0, 9 - here.length),
      nationalities: Object.entries(counts).map(([k, n]) => ({ nationality: k, count: n })).sort((a, b) => (a.nationality === '') - (b.nationality === '') || b.count - a.count || a.nationality.localeCompare(b.nationality)),
      // Waiting in the room vs reserved and on the way (on the way does not read as someone refusing the open table).
      waiting: waitOf(game).waiting, on_way: waitOf(game).on_way });
  }
  if (skipLast) return reply({ now, tables });
  const lastFor = (t) => env.DB.prepare("SELECT at, actor FROM audit_log WHERE action='telegram.copy' AND detail LIKE ? ORDER BY action, id DESC LIMIT 1").bind('%' + TARGETS[t]).first();
  const last = { group: (await lastFor('group')) || null, channel: (await lastFor('channel')) || null };
  return reply({ now, tables, last_copy: last.group, last });
}
