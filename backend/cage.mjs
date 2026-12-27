// Cage (finance) store: the cage page keeps its records as small JSON documents grouped in collections.
// GET  /cage?since=<rev>  → documents changed after that rev (deleted ones come back with deleted:true)
// POST /cage/doc          → {coll, id, op:'set'|'update'|'delete', data?, ifVersion?}
import { auditStmt } from './audit.mjs';
import { handleOperation, businessDay } from './operation.mjs';
import { managerApproval, cageSupervisor } from './cardauth.mjs';
import { str, normNo, displayName } from './members.mjs';

const COLLS = ['entries', 'players', 'midori', 'ppm', 'manpower', 'counts', 'config', 'photos', 'corrections', 'shifts'];
const SETTINGS = ['config', 'manpower']; // starting balances, rates and staff costs: changes go to the History Log
const ID = /^[A-Za-z0-9_-]{1,64}$/;
const MAX = { photos: 400000 };


// MIDORI collected the box before the tables closed: the slip covers only part of a business day. The cage works out the whole day
// (doc.rake / doc.bbj); it goes to the Operation Report too, because BB per hour divides that revenue by the whole day's table hours.
// Only for days with such a split. A number a manager typed stays, unless it is just the slip.
const CAGE_BY = 'Cage · MIDORI split';
async function midoriToReport(env, day, d, now, user) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !(d.carry || (d.cut && d.cut.rake)) || (d.cut && !d.cut.rake)) return;
  const n = (v) => Number(v) || 0;
  const sum = (o) => { const t = Object.entries(o || {}).filter(([k]) => k !== 'ALL').reduce((a, [, v]) => a + n(v), 0); return t || n((o || {}).ALL); };
  const slip = (k) => sum(d[k]) - sum((d.cut || {})[k]) + sum((d.carry || {})[k]);
  const stmts = [], notes = [];
  let tables = Object.entries(d.rake || {}).filter(([k, v]) => k !== 'ALL' && n(v) > 0).map(([k, v]) => [k.replace(/^PO/, 'T'), Math.round(n(v))]);
  if (!tables.length && sum(d.rake) > 0) { // only a total: it can still go to a table when just one was open that day
    const bd = await businessDay(env, now, day);
    const ran = (await env.DB.prepare('SELECT DISTINCT table_name FROM table_runs WHERE opened_at<? AND ifnull(closed_at,9223372036854775807)>?').bind(bd.end, bd.start).all()).results || [];
    if (ran.length === 1) tables = [[ran[0].table_name, Math.round(sum(d.rake))]];
  }
  const rev = await env.DB.prepare('SELECT revenue,updated_by FROM daily_reports WHERE day=?').bind(day).first();
  if (tables.length && (!rev || rev.revenue == null || rev.updated_by === CAGE_BY || Math.abs(rev.revenue - slip('rake')) < 1)) {
    stmts.push(env.DB.prepare('DELETE FROM table_revenue WHERE day=?').bind(day));
    for (const [k, v] of tables) stmts.push(env.DB.prepare('INSERT INTO table_revenue(day,table_name,revenue,updated_by,updated_at) VALUES(?,?,?,?,?)').bind(day, k, v, CAGE_BY, now));
    stmts.push(env.DB.prepare("INSERT INTO daily_reports(day,revenue,bbj_in,bbj_out,note,updated_by,updated_at) VALUES(?,?,NULL,NULL,'',?,?) ON CONFLICT(day) DO UPDATE SET revenue=excluded.revenue,updated_by=excluded.updated_by,updated_at=excluded.updated_at").bind(day, tables.reduce((a, [, v]) => a + v, 0), CAGE_BY, now));
    notes.push(tables.map(([k, v]) => `${k} ${v}`).join(', '));
  }
  const bbj = Math.round(sum(d.bbj) * 100), cur = await env.DB.prepare('SELECT amount_cents,updated_by FROM bbj_collect WHERE day=?').bind(day).first();
  if (!cur || cur.updated_by === CAGE_BY || Math.abs(cur.amount_cents - slip('bbj') * 100) < 1) {
    stmts.push(env.DB.prepare('INSERT INTO bbj_collect(day,amount_cents,updated_by,updated_at) VALUES(?,?,?,?) ON CONFLICT(day) DO UPDATE SET amount_cents=excluded.amount_cents,updated_by=excluded.updated_by,updated_at=excluded.updated_at').bind(day, bbj, CAGE_BY, now));
    notes.push(`BBJ collected ${(bbj / 100).toFixed(2)}`);
  }
  if (stmts.length) await env.DB.batch([...stmts, auditStmt(env, now, user || 'staff', 'report.day', `${day}: ${notes.join(' · ')} (whole business day, from the cage's MIDORI split)`)]);
}

// ----- Member cards: a card's own number (UID) points to one member. The card stores nothing else. -----
const cardUid = (v) => { const u = String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, ''); return u.length >= 4 && u.length <= 32 ? u : ''; };
async function cardMember(env, memberId) {
  const m = await env.DB.prepare('SELECT m.*, g.name group_name, EXISTS(SELECT 1 FROM member_photos p WHERE p.member_id=m.id) has_photo FROM members m LEFT JOIN member_groups g ON g.id=m.group_id WHERE m.id=?').bind(memberId).first();
  return m && { member_no: m.member_no, name: displayName(m), nickname: m.nickname || '', nationality: m.nationality || '', group_name: m.group_name || null, has_photo: !!m.has_photo, status: m.status };
}
async function handleCards(req, env, path, now, reply, user, role) {
  const manager = role === 'admin' || role === 'master';
  if (path.startsWith('/cage/card/') && req.method === 'GET') {
    const uid = cardUid(decodeURIComponent(path.slice('/cage/card/'.length)));
    if (!uid) return reply({ error: 'Not a card number.' }, 400);
    const c = await env.DB.prepare('SELECT * FROM member_cards WHERE uid=?').bind(uid).first();
    if (!c) return reply({ uid, unknown: true });
    const member = await cardMember(env, c.member_id);
    if (!c.active) return reply({ uid, inactive: true, replaced_at: c.replaced_at, member });
    return reply({ uid, card: { uid, linked_at: c.linked_at, linked_by: c.linked_by }, member });
  }
  if (path === '/cage/cards' && req.method === 'GET') {
    const q = new URL(req.url).searchParams;
    // ?all=1 → every card in use (one row per card) with its member, newest first; ?all=1&off=1 adds turned-off / replaced cards.
    if (q.get('all')) {
      const rows = (await env.DB.prepare(`SELECT c.uid,c.active,c.linked_at,c.linked_by,c.approved_by,c.replaced_at,c.replaced_by,m.member_no,m.surname,m.middle_name,m.family_name,m.nickname,m.nationality,m.status FROM member_cards c JOIN members m ON m.id=c.member_id ${q.get('off') ? '' : 'WHERE c.active=1'} ORDER BY c.active DESC, c.linked_at DESC LIMIT 5000`).all()).results || [];
      return reply({ cards: rows.map((r) => ({ uid: r.uid, active: !!r.active, linked_at: r.linked_at, linked_by: r.linked_by, approved_by: r.approved_by, replaced_at: r.replaced_at, replaced_by: r.replaced_by, member: { member_no: r.member_no, name: displayName(r), nickname: r.nickname || '', nationality: r.nationality || '', status: r.status } })) });
    }
    const no = normNo(new URL(req.url).searchParams.get('member_no') || '');
    const m = no && await env.DB.prepare('SELECT id FROM members WHERE member_no=? COLLATE NOCASE').bind(no).first();
    if (!m) return reply({ error: 'Member not found.' }, 404);
    const rows = (await env.DB.prepare('SELECT uid,active,linked_at,linked_by,approved_by,replaced_at,replaced_by FROM member_cards WHERE member_id=? ORDER BY linked_at DESC').bind(m.id).all()).results || [];
    return reply({ cards: rows.map((r) => ({ ...r, active: !!r.active })) });
  }
  if ((path === '/cage/card/link' || path === '/cage/card/off') && req.method === 'POST') {
    if (role === 'senior') return reply({ error: 'Read only.' }, 403);
    const b = await req.json().catch(() => ({}));
    const uid = cardUid(b.uid);
    if (!uid) return reply({ error: 'Tap the card first.' }, 400);
    // Cards are given and replaced with a manager's approval: signed in as a manager, or a manager types their Admin username + password.
    let approver = manager ? String(user || '') : null;
    if (!approver && b.approved_by_name) { approver = await cageSupervisor(env, b.approved_by_name); if (!approver) return reply({ error: 'Choose who approved.' }, 403); }
    if (!approver) { const a = await managerApproval(env, b.approver_user, b.approver_password, now); if (a.error) return reply({ error: a.error }, a.status); approver = a.name; }
    const cur = await env.DB.prepare('SELECT * FROM member_cards WHERE uid=?').bind(uid).first();
    if (path === '/cage/card/off') {
      if (!cur || !cur.active) return reply({ error: 'This card is not in use.' }, 404);
      await env.DB.batch([
        env.DB.prepare('UPDATE member_cards SET active=0,replaced_at=?,replaced_by=? WHERE uid=?').bind(now, approver, uid),
        auditStmt(env, now, user || 'staff', 'member.card', `Card ${uid} turned off (lost / broken) · approved by ${approver}`, cur.member_id),
      ]);
      return reply({ ok: true });
    }
    const no = normNo(b.member_no || '');
    const m = no && await env.DB.prepare('SELECT id,member_no FROM members WHERE member_no=? COLLATE NOCASE').bind(no).first();
    if (!m) return reply({ error: 'Member not found.' }, 404);
    if (cur && cur.active && cur.member_id !== m.id) {
      const other = await cardMember(env, cur.member_id);
      return reply({ error: `This card already belongs to ${other ? other.name + ' #' + other.member_no : 'another member'}.`, owner: other }, 409);
    }
    if (cur && cur.active && cur.member_id === m.id) return reply({ ok: true, unchanged: true });
    const old = (await env.DB.prepare('SELECT uid FROM member_cards WHERE member_id=? AND active=1 AND uid<>?').bind(m.id, uid).all()).results || [];
    await env.DB.batch([
      env.DB.prepare('UPDATE member_cards SET active=0,replaced_at=?,replaced_by=? WHERE member_id=? AND active=1 AND uid<>?').bind(now, approver, m.id, uid),
      env.DB.prepare('INSERT INTO member_cards(uid,member_id,active,linked_at,linked_by,approved_by,replaced_at,replaced_by) VALUES(?,?,1,?,?,?,NULL,NULL) ON CONFLICT(uid) DO UPDATE SET member_id=excluded.member_id,active=1,linked_at=excluded.linked_at,linked_by=excluded.linked_by,approved_by=excluded.approved_by,replaced_at=NULL,replaced_by=NULL')
        .bind(uid, m.id, now, str(user || 'staff', 60), approver),
      auditStmt(env, now, user || 'staff', 'member.card', `Card ${uid} linked${old.length ? ' (replaces ' + old.map((o) => o.uid).join(', ') + ')' : ''} · approved by ${approver}`, m.id),
    ]);
    return reply({ ok: true, member: await cardMember(env, m.id), replaced: old.map((o) => o.uid) });
  }
  return null;
}

export async function handleCage(req, env, path, now, reply, user, role) {
  if (path === '/cage/cards' || path.startsWith('/cage/card/')) { const r = await handleCards(req, env, path, now, reply, user, role); if (r) return r; }
  if (path === '/cage' && req.method === 'GET') {
    const since = Math.max(0, Math.floor(Number(new URL(req.url).searchParams.get('since')) || 0));
    const PAGE = 2000;
    let rows = (await env.DB.prepare("SELECT coll,id,data,deleted,version,rev FROM cage_docs WHERE rev>? AND coll<>'photos' ORDER BY rev LIMIT ?").bind(since, PAGE).all()).results || [];
    const full = rows.length === PAGE;
    // A full page may end in the middle of documents sharing one rev (several documents saved in one go). The next page
    // starts after the last rev, so take every document of that last rev in this page, or some would never load.
    if (full) {
      const last = rows[rows.length - 1].rev;
      const tail = (await env.DB.prepare("SELECT coll,id,data,deleted,version,rev FROM cage_docs WHERE rev=? AND coll<>'photos'").bind(last).all()).results || [];
      rows = rows.filter((r) => r.rev !== last).concat(tail);
    }
    const meta = await env.DB.prepare('SELECT rev FROM cage_meta WHERE id=1').first();
    return reply({
      rev: meta ? meta.rev : 0,
      more: full,
      docs: rows.map((r) => ({ coll: r.coll, id: r.id, version: r.version, rev: r.rev, deleted: !!r.deleted, data: r.deleted ? null : JSON.parse(r.data) })),
      user, role,
    });
  }
  // PPM buy-in and cash-out per player for a business day, for the cage's comparison (names and numbers only).
  if (path === '/cage/ppm' && req.method === 'GET') {
    const day = new URL(req.url).searchParams.get('day') || '';
    const u = new URL('https://x/operation'); if (/^\d{4}-\d{2}-\d{2}$/.test(day)) u.searchParams.set('day', day);
    const op = await handleOperation(new Request(u), env, now, (o) => o, 'admin');
    if (!op || op.error) return reply({ error: (op && op.error) || 'PPM not available' }, 500);
    return reply({ day: op.day, rows: (op.visitor_list || []).map((v) => ({ no: v.member_no || null, name: v.member_no ? (v.nickname || v.name) : v.name, buy_in: v.buy_in || 0, cash_out: v.cash_out || 0, playing: !!v.playing_now, open: v.missing_cash_out || 0 })) });
  }
  // Insurance tickets from the insurance page, per business day, so the cage counts insurance chips without typing them again.
  // Settled only: miss = house keeps the premium (+), hit = house paid the payout (−). Pending tickets are listed, not counted.
  if (path === '/cage/insurance' && req.method === 'GET') {
    const q = new URL(req.url).searchParams, ok = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d || '');
    const from = q.get('from'), to = q.get('to');
    if (!ok(from) || !ok(to) || from > to) return reply({ error: 'Give from and to days.' }, 400);
    const rows = (await env.DB.prepare("SELECT id,day,created_at,table_name,pot,amount,payout,result FROM insurance_tickets WHERE day>=? AND day<=? AND result<>'void' ORDER BY id LIMIT 5000").bind(from, to).all()).results || [];
    const days = {};
    for (const r of rows) {
      const d = days[r.day] = days[r.day] || { net: 0, sold: 0, paid: 0, kept: 0, hits: 0, misses: 0, pending: 0, pending_amount: 0, tickets: 0 };
      d.tickets++; d.sold += r.amount;
      if (r.result === 'miss') { d.misses++; d.kept += r.amount; d.net += r.amount; }
      else if (r.result === 'hit') { d.hits++; d.paid += r.payout; d.net -= r.payout; }
      else { d.pending++; d.pending_amount += r.amount; }
    }
    return reply({ from, to, days, tickets: rows.filter((r) => r.day === to) });
  }
  if (path.startsWith('/cage/photo/') && req.method === 'GET') {
    const id = path.slice('/cage/photo/'.length);
    if (!ID.test(id)) return reply({ error: 'Bad id' }, 400);
    const r = await env.DB.prepare("SELECT data FROM cage_docs WHERE coll='photos' AND id=? AND deleted=0").bind(id).first();
    return r ? reply(JSON.parse(r.data)) : reply({ error: 'Not found' }, 404);
  }
  // Staff schedule for the admin console: the tip roster (from cage settings) and the days off saved per business day.
  if (path === '/cage/schedule' && req.method === 'GET') {
    const q = new URL(req.url).searchParams, ok = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d || '');
    const from = q.get('from'), to = q.get('to');
    if (!ok(from) || !ok(to) || from > to) return reply({ error: 'Give from and to days.' }, 400);
    const st = await env.DB.prepare("SELECT data FROM cage_docs WHERE coll='config' AND id='settings' AND deleted=0").first();
    const set = st ? JSON.parse(st.data) : {};
    const rows = (await env.DB.prepare("SELECT id,data FROM cage_docs WHERE coll='shifts' AND deleted=0 AND id>=? AND id<=? ORDER BY id").bind(from, to).all()).results || [];
    // The roster in force at the end of the range (roster changes take effect from a business day).
    const hist = (Array.isArray(set.tipStaffHist) ? set.tipStaffHist : []).filter((h) => h && h.from <= to).sort((a, b) => a.from.localeCompare(b.from)).pop();
    return reply({ tipStaff: hist && Array.isArray(hist.pool) ? { pool: hist.pool, personal: hist.personal || [] } : set.tipStaff || null, days: rows.map((r) => ({ day: r.id, ...JSON.parse(r.data) })) });
  }
  if (path === '/cage/doc' && req.method === 'POST') {
    const raw = await req.text();
    if (raw.length > 450000) return reply({ error: 'Too large' }, 413);
    const b = JSON.parse(raw);
    const { coll, id, op } = b || {};
    if (!COLLS.includes(coll) || typeof id !== 'string' || !ID.test(id) || !['set', 'update', 'delete'].includes(op)) return reply({ error: 'Invalid request' }, 400);
    // Every signed-in staff account has full access to the cage (record, void, delete, settings); every change is logged.
    if (op !== 'delete' && (!b.data || typeof b.data !== 'object' || Array.isArray(b.data))) return reply({ error: 'Invalid data' }, 400);
    const cur = await env.DB.prepare('SELECT data,deleted,version FROM cage_docs WHERE coll=? AND id=?').bind(coll, id).first();
    if (b.ifVersion != null && (!cur || cur.version !== b.ifVersion)) return reply({ error: 'Someone else changed this. Reload and try again.' }, 409);
    if (op === 'update' && (!cur || cur.deleted)) return reply({ error: 'Not found' }, 404);
    let data = null;
    if (op === 'set') data = b.data;
    if (op === 'update') data = { ...JSON.parse(cur.data), ...b.data };
    // Entries keep who recorded them (set by the server, not the browser) and who voided them.
    if (coll === 'entries' && data) {
      const old = cur && !cur.deleted ? JSON.parse(cur.data) : null;
      data = { ...data, by: (old && old.by) || String(user || '') };
      if (data.voided && !(old && old.voided)) data.voidedBy = String(user || '');
      else if (old && old.voidedBy) data.voidedBy = old.voidedBy;
    }
    // Correction requests: anyone asks. Any cage login may approve or reject, money changes included, but must name the
    // supervisor who approved (the owner approves as himself). decidedBy = the supervisor, decidedOn = the login that pressed it.
    if (coll === 'corrections') {
      const old = cur && !cur.deleted ? JSON.parse(cur.data) : null;
      if (op === 'delete') return reply({ error: 'Correction requests are kept.' }, 403);
      if (!old) { if (data.status !== 'pending') return reply({ error: 'A new request starts as pending.' }, 400); data = { ...data, requestedBy: String(user || '') }; }
      else {
        if (old.status !== 'pending') return reply({ error: 'This request was already decided.' }, 409);
        if (['approved', 'rejected'].includes(data.status)) {
          const sup = role === 'master' ? String(user || '') : String(data.decidedBy || '').trim().slice(0, 60);
          if (!sup) return reply({ error: 'Choose the supervisor who approved. 請選擇批准的主管。' }, 400);
          data = { ...old, status: data.status, note: String(data.note || '').slice(0, 300), newEntry: data.newEntry || null, decidedBy: sup, decidedOn: String(user || ''), decidedAt: new Date(now * 1000).toISOString() };
        } else data = { ...old };
      }
    }
    const text = data ? JSON.stringify(data) : null;
    if (text && text.length > (MAX[coll] || 120000)) return reply({ error: 'Too large' }, 413);
    const version = cur ? cur.version + 1 : 1;
    const stmts = [
      env.DB.prepare('UPDATE cage_meta SET rev=rev+1 WHERE id=1'),
      env.DB.prepare('INSERT INTO cage_docs(coll,id,data,deleted,version,rev,updated,updated_by) VALUES(?,?,?,?,?,(SELECT rev FROM cage_meta WHERE id=1),?,?) ' +
        'ON CONFLICT(coll,id) DO UPDATE SET data=excluded.data,deleted=excluded.deleted,version=excluded.version,rev=excluded.rev,updated=excluded.updated,updated_by=excluded.updated_by WHERE cage_docs.version=?')
        .bind(coll, id, text || 'null', op === 'delete' ? 1 : 0, version, now, String(user || ''), cur ? cur.version : 0),
    ];
    if (SETTINGS.includes(coll) || op === 'delete' || coll === 'counts') {
      const what = coll === 'counts' && data ? `${data.kind || ''} count ${data.day || ''}`.trim() : `${coll}/${id}`;
      stmts.push(auditStmt(env, now, user || 'staff', 'cage.' + (op === 'delete' ? 'delete' : coll === 'counts' ? 'count' : 'settings'), what));
    }
    const res = await env.DB.batch(stmts);
    if (!res[1].meta.changes) return reply({ error: 'Someone else changed this. Reload and try again.' }, 409);
    if (coll === 'midori' && data) { try { await midoriToReport(env, id, data, now, user); } catch (e) { try { await auditStmt(env, now, user || 'staff', 'report.day', `${id}: could not copy MIDORI's numbers to the report: ${String(e && e.message || e).slice(0, 150)}`).run(); } catch {} } }
    const meta = await env.DB.prepare('SELECT rev FROM cage_meta WHERE id=1').first();
    return reply({ ok: true, version, rev: meta.rev });
  }
  return null;
}
