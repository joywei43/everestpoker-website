// Event posters that pop up over the public waiting list (closed with ✕).
// Managers add them in Admin → Promotions; each has optional show-from / show-until dates (Manila days).
import { auditStmt } from './audit.mjs';

export const isPostersPath = (path) => path === '/posters/all' || path === '/posters/new' || /^\/posters\/\d+(\/delete)?$/.test(path);
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila' }).format(new Date());
const DAY = /^(\d{4}-\d{2}-\d{2})?$/;
const IMG = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;
const MAX = 1_500_000; // data-URL length (about 1.1 MB image); the admin page shrinks photos before upload
const row = (p) => ({ id: p.id, title: p.title, starts: p.starts, ends: p.ends, active: !!p.active, sort: p.sort, v: p.updated_at, updated_by: p.updated_by });

export async function handlePostersPublic(req, env, path, now, reply, headers) {
  if (path === '/posters') {
    const d = today();
    const { results } = await env.DB.prepare("SELECT id,title,updated_at FROM wait_posters WHERE active=1 AND (starts='' OR starts<=?) AND (ends='' OR ends>=?) ORDER BY sort,id").bind(d, d).all();
    return reply({ posters: results.map((p) => ({ id: p.id, title: p.title, v: p.updated_at })) });
  }
  const id = Number(/^\/posters\/(\d+)\.jpg$/.exec(path)[1]);
  const p = await env.DB.prepare('SELECT data FROM wait_posters WHERE id=?').bind(id).first();
  if (!p) return reply({ error: 'Not found' }, 404);
  const [, type, b64] = /^data:(image\/\w+);base64,(.*)$/.exec(p.data);
  const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  return new Response(bytes, { headers: { ...headers, 'Content-Type': type, 'Cache-Control': 'public, max-age=300' } });
}

export async function handlePosters(req, env, path, now, reply, user, role) {
  const manager = role !== 'staff';
  if (path === '/posters/all' && req.method === 'GET') {
    const { results } = await env.DB.prepare('SELECT id,title,starts,ends,active,sort,updated_at,updated_by FROM wait_posters ORDER BY sort,id').all();
    return reply({ posters: results.map(row), today: today() });
  }
  if (req.method !== 'POST') return null;
  if (!manager) return reply({ error: 'Only managers can change posters.' }, 403);
  if (Number(req.headers.get('content-length')) > MAX + 5000) return reply({ error: 'Picture too large' }, 413);
  const text = await req.text();
  if (text.length > MAX + 5000) return reply({ error: 'Picture too large' }, 413);
  const b = text ? JSON.parse(text) : {};
  const del = /\/delete$/.test(path), id = path === '/posters/new' ? null : Number(path.split('/')[2]);
  if (del) {
    const p = await env.DB.prepare('SELECT title FROM wait_posters WHERE id=?').bind(id).first();
    if (!p) return reply({ error: 'Not found' }, 404);
    await env.DB.batch([env.DB.prepare('DELETE FROM wait_posters WHERE id=?').bind(id), auditStmt(env, now, user || 'staff', 'poster.delete', `Waiting list poster #${id} "${p.title}" deleted`)]);
    return reply({ ok: true });
  }
  const title = String(b.title ?? '').trim().slice(0, 120), starts = String(b.starts ?? ''), ends = String(b.ends ?? '');
  if (!DAY.test(starts) || !DAY.test(ends) || (starts && ends && ends < starts)) return reply({ error: 'Check the dates (Show until must be on or after Show from).' }, 400);
  const sort = Number.isSafeInteger(Number(b.sort)) ? Number(b.sort) : 0, active = b.active === false ? 0 : 1;
  if (b.data !== undefined && (typeof b.data !== 'string' || !IMG.test(b.data) || b.data.length > MAX)) return reply({ error: 'The picture must be a JPEG, PNG or WebP under about 1 MB.' }, 400);
  if (id === null) {
    if (!b.data) return reply({ error: 'Choose a poster picture.' }, 400);
    const r = await env.DB.prepare('INSERT INTO wait_posters(title,data,starts,ends,active,sort,created_at,created_by,updated_at,updated_by) VALUES(?,?,?,?,?,?,?,?,?,?) RETURNING id').bind(title, b.data, starts, ends, active, sort, now, user || '', now, user || '').first();
    await auditStmt(env, now, user || 'staff', 'poster.add', `Waiting list poster #${r.id} "${title}" added${starts || ends ? ` (${starts || '…'} – ${ends || '…'})` : ''}`).run();
    return reply({ id: r.id });
  }
  const cur = await env.DB.prepare('SELECT id FROM wait_posters WHERE id=?').bind(id).first();
  if (!cur) return reply({ error: 'Not found' }, 404);
  await env.DB.batch([
    env.DB.prepare(`UPDATE wait_posters SET title=?,starts=?,ends=?,active=?,sort=?,${b.data ? 'data=?,' : ''}updated_at=?,updated_by=? WHERE id=?`).bind(...[title, starts, ends, active, sort, ...(b.data ? [b.data] : []), now, user || '', id]),
    auditStmt(env, now, user || 'staff', 'poster.edit', `Waiting list poster #${id} "${title}" saved · ${active ? 'on' : 'off'}${b.data ? ' · new picture' : ''}`),
  ]);
  return reply({ ok: true });
}
