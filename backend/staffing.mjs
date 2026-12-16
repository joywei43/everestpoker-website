// Staffing (manpower) system: staff directory with skills, shift templates with the roles each shift needs,
// day plans (who works which shift as what), attendance, leave requests and staffing reports.
// Everything is kept as small JSON documents in staffing_docs, grouped by kind.
//   GET  /staffing?from=YYYY-MM-DD&to=YYYY-MM-DD → settings, people, templates, the days / attendance / leave in the range, the tip roster
//   GET  /staffing/stats?from&to&weeks=6        → table hours per business day and average tables open per weekday and hour
//   POST /staffing/doc {kind, id, op:'set'|'delete', data?, ifVersion?}
// A saved day plan (and its attendance) is copied to the cage's tip schedule (cage_docs 'shifts'), so shared tips follow who worked.
import { auditStmt } from './audit.mjs';

const KINDS = ['settings', 'person', 'template', 'day', 'attend', 'leave'];
const MANAGER_KINDS = ['settings', 'person', 'template', 'day'];
const ID = /^[A-Za-z0-9_-]{1,64}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MAX = 60000;
const HOUR = 3600, TZ = 8 * HOUR, BIZ_START = 12; // business day runs 12:00 → 11:59 next day (Manila)

const all = async (s) => (await s.all()).results || [];
const isManager = (role) => role === 'admin' || role === 'master';
const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const dayStart = (d) => Date.parse(d + 'T00:00:00Z') / 1000 - TZ; // Manila midnight, unix seconds
const lc = (s) => String(s || '').trim().toLowerCase();

async function getDoc(env, kind, id) {
  const r = await env.DB.prepare('SELECT data,version,deleted FROM staffing_docs WHERE kind=? AND id=?').bind(kind, id).first();
  return r && !r.deleted ? { ...JSON.parse(r.data), _v: r.version } : null;
}
async function listKind(env, kind, where = '', ...args) {
  const rows = await all(env.DB.prepare(`SELECT id,data,version,updated,updated_by FROM staffing_docs WHERE kind=? AND deleted=0 ${where} ORDER BY id`).bind(kind, ...args));
  return rows.map((r) => ({ id: r.id, ...JSON.parse(r.data), _v: r.version, _at: r.updated, _by: r.updated_by }));
}

// The cage's tip roster in force on a business day (roster changes take effect from a day).
async function tipRoster(env, day) {
  const st = await env.DB.prepare("SELECT data FROM cage_docs WHERE coll='config' AND id='settings' AND deleted=0").first();
  const set = st ? JSON.parse(st.data) : {};
  const hist = (Array.isArray(set.tipStaffHist) ? set.tipStaffHist : []).filter((h) => h && h.from <= day).sort((a, b) => a.from.localeCompare(b.from)).pop();
  const ts = hist && Array.isArray(hist.pool) ? hist : set.tipStaff;
  if (!ts || !Array.isArray(ts.pool)) return [];
  return [...ts.pool, ...(ts.personal || [])].map(([role, names]) => ({ role, names: Array.isArray(names) ? names : [] }));
}

const shiftText = (t) => {
  const p = (s) => { const [h, m] = String(s || '0:0').split(':'); return String(+h).padStart(2, '0') + (m && m !== '00' ? ':' + m : ''); };
  return t && t.start && t.end ? `${p(t.start)}-${p(t.end)}` : '';
};

// Copy one day's plan to the cage tip schedule. Only roster names that are in the staffing directory are marked off;
// anyone the directory does not know keeps the old rule (counted as working).
export async function syncTips(env, day, now, user) {
  const plan = await getDoc(env, 'day', day);
  if (!plan) return { synced: false };
  const settings = await getDoc(env, 'settings', 'main');
  if (!settings || settings.tipSync !== true) return { synced: false, reason: 'tip sync is off' }; // turned on in Shifts & rules once the plan is trusted
  const [attend, people, templates, groups] = [await getDoc(env, 'attend', day), await listKind(env, 'person'), await listKind(env, 'template'), await tipRoster(env, day)];
  const roster = groups.flatMap((g) => g.names);
  if (!roster.length) return { synced: false, reason: 'no tip roster' };
  const tipName = new Map(); // directory name (lower) → roster name
  for (const p of people) { const want = lc(p.tipName || p.name); const r = roster.find((n) => lc(n) === want); if (r) tipName.set(lc(p.name), r); }
  const known = new Set(tipName.values());
  const tpl = new Map(templates.map((t) => [t.id, t]));
  const absent = new Set(Object.entries((attend && attend.marks) || {}).filter(([, m]) => m && m.status === 'absent').map(([n]) => lc(n)));
  const working = new Map(); // roster name → shift text
  // Acting Floor: someone planned as Floor that day who is not in the tip roster's Floor group takes the Floor share (tip policy, 16 Dec 2026).
  const floorGroup = (groups.find((g) => /floor/i.test(g.role)) || {}), acting = {};
  if (plan.type !== 'closed') {
    for (const s of Array.isArray(plan.shifts) ? plan.shifts : []) {
      const t = { ...(tpl.get(s.tpl) || {}), ...(s.start ? { start: s.start } : {}), ...(s.end ? { end: s.end } : {}) };
      for (const [role, names] of Object.entries(s.assign || {})) for (const n of Array.isArray(names) ? names : []) {
        const r = tipName.get(lc(n)); if (!r || absent.has(lc(n))) continue;
        if (!working.has(r)) working.set(r, shiftText(t));
        if (role === 'floor' && floorGroup.role && !(floorGroup.names || []).includes(r)) acting[r] = floorGroup.role;
      }
    }
  }
  // Absent is kept apart from a day off: Service and Cage still share tips on a day off, but not when absent.
  const absentNames = roster.filter((n) => known.has(n) && !working.has(n) && [...absent].some((a) => tipName.get(a) === n));
  const off = roster.filter((n) => known.has(n) && !working.has(n) && !absentNames.includes(n));
  const shift = Object.fromEntries([...working].filter(([, t]) => t));
  const doc = { off, absent: absentNames, acting, shift, by: String(user || ''), at: new Date(now * 1000).toISOString(), src: 'staffing' };
  const cur = await env.DB.prepare("SELECT version FROM cage_docs WHERE coll='shifts' AND id=?").bind(day).first();
  await env.DB.batch([
    env.DB.prepare('UPDATE cage_meta SET rev=rev+1 WHERE id=1'),
    env.DB.prepare("INSERT INTO cage_docs(coll,id,data,deleted,version,rev,updated,updated_by) VALUES('shifts',?,?,0,?,(SELECT rev FROM cage_meta WHERE id=1),?,?) " +
      'ON CONFLICT(coll,id) DO UPDATE SET data=excluded.data,deleted=0,version=excluded.version,rev=excluded.rev,updated=excluded.updated,updated_by=excluded.updated_by')
      .bind(day, JSON.stringify(doc), cur ? cur.version + 1 : 1, now, String(user || '')),
  ]);
  return { synced: true, off: off.length, working: working.size };
}

// Table hours per business day and the average number of tables open per weekday and hour (12:00 … 11:00).
async function stats(env, from, to, weeks) {
  const histFrom = addDays(to, -7 * weeks + 1);
  const lo = dayStart(from < histFrom ? from : histFrom) + BIZ_START * HOUR, hi = dayStart(addDays(to, 1)) + BIZ_START * HOUR;
  const runs = await all(env.DB.prepare('SELECT opened_at,closed_at FROM table_runs WHERE opened_at<? AND ifnull(closed_at,9223372036854775807)>?').bind(hi, lo));
  const nowS = Math.floor(Date.now() / 1000), end = (r) => Math.min(r.closed_at == null ? nowS : r.closed_at, nowS);
  const tableHours = {};
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const a = dayStart(d) + BIZ_START * HOUR, b = a + 24 * HOUR;
    const secs = runs.reduce((s, r) => s + Math.max(0, Math.min(end(r), b) - Math.max(r.opened_at, a)), 0);
    // Tournament tables from the tournament log, unless a supervisor typed that day's tournament tables by hand.
    let tsecs = 0;
    const plan = await getDoc(env, 'day', d);
    if (!(plan && Array.isArray(plan.extraTables) && plan.extraTables.length)) {
      try { for (const r of await tourneyRuns(env, d, nowS)) tsecs += Math.max(0, Math.min(r.closed_at == null ? nowS : r.closed_at, b) - Math.max(r.opened_at, a)); } catch (e) {}
    }
    tableHours[d] = Math.round((secs + tsecs) / 360) / 10;
  }
  const sum = Array.from({ length: 7 }, () => Array(24).fill(0)), n = Array(7).fill(0);
  for (let d = histFrom; d <= to; d = addDays(d, 1)) {
    const base = dayStart(d) + BIZ_START * HOUR; if (base > nowS) break;
    const wd = new Date(d + 'T00:00:00Z').getUTCDay(); n[wd]++;
    for (let h = 0; h < 24; h++) { const t = base + h * HOUR + 1800; if (t > nowS) break; sum[wd][h] += runs.filter((r) => r.opened_at <= t && end(r) > t).length; }
  }
  const byWeekday = sum.map((row, wd) => row.map((v) => (n[wd] ? Math.round((v / n[wd]) * 10) / 10 : 0)));
  return { from, to, weeks, histFrom, startHour: BIZ_START, tableHours, byWeekday, samples: n };
}

// Tournament tables of a business day, rebuilt from the tournament's own log: a table is open from the moment
// someone sits at it until its last player leaves (bust, move, table break, final table) or the tournament ends.
// Tables empty for under 10 minutes (bust then re-entry) stay open. Tournaments typed in afterwards from paper are skipped.
const keyOf = (n) => String(n || '').replace(/\s#\S+$/, '').trim().toLowerCase();
export async function tourneyRuns(env, day, now) {
  const ts = await all(env.DB.prepare("SELECT id,status,finished_at FROM tourneys WHERE day=? AND status!='cancelled'").bind(day));
  const out = [];
  for (const t of ts) {
    const evs = await all(env.DB.prepare('SELECT at,kind,detail FROM tourney_events WHERE tourney_id=? ORDER BY at,id').bind(t.id));
    if (evs.some((e) => e.kind === 'setup' && /^Typed in from the paper sheet/.test(e.detail))) continue;
    const where = new Map(), openSince = new Map(), runs = [];
    const count = (tbl) => [...where.values()].filter((x) => x === tbl).length;
    const settle = (at) => {
      const tables = new Set([...where.values(), ...openSince.keys()]);
      for (const tb of tables) {
        const n = count(tb);
        if (n > 0 && !openSince.has(tb)) { const last = runs.filter((r) => r.table_name === tb).pop(); if (last && at - last.closed_at < 600) { runs.splice(runs.indexOf(last), 1); openSince.set(tb, last.opened_at); } else openSince.set(tb, at); }
        if (n === 0 && openSince.has(tb)) { runs.push({ table_name: tb, opened_at: openSince.get(tb), closed_at: at }); openSince.delete(tb); }
      }
    };
    let ended = null;
    for (const e of evs) {
      const d = String(e.detail || ''); let m;
      if (e.kind === 'seat' && (m = d.match(/^(.+?) · .*→ (\S+) seat \d+/))) where.set(keyOf(m[1]), m[2]);
      else if (e.kind === 'move') { for (const part of d.slice(d.indexOf(': ') + 2).split(' · ')) if ((m = part.match(/^(.+) \S*#\d+ → (\S+)#\d+$/))) where.set(keyOf(m[1]), m[2]); }
      else if (e.kind === 'bust') { for (const n of d.split(' out · ')[0].split(', ')) where.delete(keyOf(n)); }
      else if (e.kind === 'undo' && (m = d.match(/^(.+) back in \((\S+) seat/))) where.set(keyOf(m[1]), m[2]);
      else if (e.kind === 'void' && /^Buy-in /.test(d) && (m = d.match(/cancelled · (.+?) · /))) where.delete(keyOf(m[1]));
      else if (e.kind === 'setup' && (m = d.match(/^\S+ not opened yet · (.+) wait/))) { for (const n of m[1].split(', ')) where.delete(keyOf(n)); }
      else if (e.kind === 'finish') { where.clear(); ended = e.at; }
      settle(e.at);
    }
    const end = t.status === 'finished' ? (ended || t.finished_at || now) : null;
    for (const [tb, since] of openSince) runs.push({ table_name: tb, opened_at: since, closed_at: end });
    out.push(...runs.map((r) => ({ ...r, tourney: t.id })));
  }
  return out;
}

export async function handleStaffing(req, env, path, now, reply, user, role) {
  if (path === '/staffing' && req.method === 'GET') {
    const q = new URL(req.url).searchParams, from = q.get('from'), to = q.get('to');
    if (!DAY.test(from || '') || !DAY.test(to || '') || from > to) return reply({ error: 'Give from and to days.' }, 400);
    if (Date.parse(to) - Date.parse(from) > 120 * 864e5) return reply({ error: 'Ask for 120 days or fewer.' }, 400);
    const settings = await getDoc(env, 'settings', 'main');
    const leaves = (await listKind(env, 'leave')).filter((l) => l.to >= addDays(from, -60) && l.from <= addDays(to, 60));
    return reply({
      me: user, role, settings: settings || null,
      people: await listKind(env, 'person'), templates: await listKind(env, 'template'),
      days: await listKind(env, 'day', 'AND id>=? AND id<=?', from, to),
      attend: await listKind(env, 'attend', 'AND id>=? AND id<=?', from, to),
      leaves, tipRoster: await tipRoster(env, to),
    });
  }
  // Table runs of one business day (12:00 → 11:59 Manila), for comparing staff hours with tables open.
  if (path === '/staffing/runs' && req.method === 'GET') {
    const day = new URL(req.url).searchParams.get('day');
    if (!DAY.test(day || '')) return reply({ error: 'Give a day.' }, 400);
    const a = dayStart(day) + BIZ_START * HOUR, b = a + 24 * HOUR;
    const runs = await all(env.DB.prepare('SELECT table_name,opened_at,closed_at FROM table_runs WHERE opened_at<? AND ifnull(closed_at,9223372036854775807)>? ORDER BY table_name,opened_at').bind(b, a));
    let tourney = []; try { tourney = await tourneyRuns(env, day, now); } catch (e) { tourney = []; }
    return reply({ day, start: a, end: b, now, runs, tourney });
  }
  if (path === '/staffing/stats' && req.method === 'GET') {
    const q = new URL(req.url).searchParams, from = q.get('from'), to = q.get('to'), weeks = Math.min(12, Math.max(1, Math.floor(Number(q.get('weeks')) || 6)));
    if (!DAY.test(from || '') || !DAY.test(to || '') || from > to || Date.parse(to) - Date.parse(from) > 120 * 864e5) return reply({ error: 'Give from and to days (120 days or fewer).' }, 400);
    return reply(await stats(env, from, to, weeks));
  }
  if (path === '/staffing/doc' && req.method === 'POST') {
    const raw = await req.text(); if (raw.length > MAX + 2000) return reply({ error: 'Too large' }, 413);
    const b = JSON.parse(raw || '{}'), { kind, id, op } = b;
    if (!KINDS.includes(kind) || typeof id !== 'string' || !ID.test(id) || !['set', 'delete'].includes(op)) return reply({ error: 'Invalid request' }, 400);
    if ((kind === 'day' || kind === 'attend') && !DAY.test(id)) return reply({ error: 'Invalid day' }, 400);
    if (op === 'set' && (!b.data || typeof b.data !== 'object' || Array.isArray(b.data))) return reply({ error: 'Invalid data' }, 400);
    if (MANAGER_KINDS.includes(kind) && !isManager(role)) return reply({ error: 'Only a manager can change the staff list, shifts and the plan.' }, 403);
    const cur = await env.DB.prepare('SELECT data,deleted,version FROM staffing_docs WHERE kind=? AND id=?').bind(kind, id).first();
    const old = cur && !cur.deleted ? JSON.parse(cur.data) : null;
    if (b.ifVersion != null && (cur ? cur.version : 0) !== b.ifVersion) return reply({ error: 'Someone else changed this. Reload and try again.' }, 409);
    // Shift codes: only the owner (Master login) adds a new one or deletes one; managers can still edit existing ones (17 Dec 2026).
    if (kind === 'template' && (!old || op === 'delete') && role !== 'master') return reply({ error: 'Only the owner can add or delete a shift.' }, 403);
    let data = op === 'set' ? { ...b.data } : null;
    if (data) for (const k of Object.keys(data)) if (k.startsWith('_')) delete data[k];
    let detail = `${kind}/${id}`;
    // Leave: anyone asks (pending); a manager approves or rejects; the asker can withdraw a pending request.
    if (kind === 'leave') {
      if (op === 'delete') {
        if (!old) return reply({ error: 'Not found' }, 404);
        if (!isManager(role) && !(old.status === 'pending' && lc(old.requestedBy) === lc(user))) return reply({ error: 'Only a manager can remove this.' }, 403);
      } else if (!old) {
        if (!isManager(role)) data.status = 'pending';
        data.requestedBy = String(user || '');
        if (data.status !== 'pending') { data.decidedBy = String(user || ''); data.decidedAt = new Date(now * 1000).toISOString(); }
      } else {
        if (!isManager(role)) return reply({ error: 'Only a manager can approve or change leave.' }, 403);
        data.requestedBy = old.requestedBy;
        if (data.status !== old.status) { data.decidedBy = String(user || ''); data.decidedAt = new Date(now * 1000).toISOString(); }
      }
      if (data && (!DAY.test(data.from || '') || !DAY.test(data.to || '') || data.from > data.to || !String(data.name || '').trim())) return reply({ error: 'Give a name and the from / to days.' }, 400);
      if (data && !['pending', 'approved', 'rejected'].includes(data.status)) return reply({ error: 'Unknown status.' }, 400);
      detail = `leave ${(data || old).name} ${(data || old).from}→${(data || old).to} ${op === 'delete' ? 'removed' : data.status}`;
    }
    if (kind === 'attend' && data) data.by = String(user || '');
    const text = data ? JSON.stringify(data) : 'null';
    if (text.length > MAX) return reply({ error: 'Too large' }, 413);
    const version = cur ? cur.version + 1 : 1;
    const res = await env.DB.batch([
      env.DB.prepare('INSERT INTO staffing_docs(kind,id,data,deleted,version,updated,updated_by) VALUES(?,?,?,?,?,?,?) ' +
        'ON CONFLICT(kind,id) DO UPDATE SET data=excluded.data,deleted=excluded.deleted,version=excluded.version,updated=excluded.updated,updated_by=excluded.updated_by WHERE staffing_docs.version=?')
        .bind(kind, id, text, op === 'delete' ? 1 : 0, version, now, String(user || ''), cur ? cur.version : 0),
      auditStmt(env, now, user || 'staff', 'staffing.' + (op === 'delete' ? 'delete' : kind), detail),
    ]);
    if (!res[0].meta.changes) return reply({ error: 'Someone else changed this. Reload and try again.' }, 409);
    let tips = null;
    if (kind === 'day' || kind === 'attend') { try { tips = await syncTips(env, id, now, user); } catch (e) { tips = { synced: false, error: String(e && e.message || e).slice(0, 200) }; } }
    if (kind === 'day' && op === 'delete') tips = { synced: false, reason: 'plan removed; the tip schedule for this day is kept as it was' };
    return reply({ ok: true, version, tips });
  }
  return null;
}
