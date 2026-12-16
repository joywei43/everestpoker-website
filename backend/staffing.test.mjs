import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import worker from './worker.mjs';
import { staffSql } from './create-staff.mjs';

const sql = new DatabaseSync(':memory:');
const schema = readFileSync(new URL('./schema.sql', import.meta.url), 'utf8');
sql.exec(schema); sql.exec(schema);
const stmt = (q) => { let a = []; return { bind(...v) { a = v; return this; }, async first() { return sql.prepare(q).get(...a) || null; }, async all() { return { results: sql.prepare(q).all(...a) }; }, async run() { const r = sql.prepare(q).run(...a); return { meta: { changes: Number(r.changes) } }; } }; };
const DB = { prepare: stmt, async batch(l) { sql.exec('BEGIN'); try { const o = []; for (const s of l) o.push(await s.run()); sql.exec('COMMIT'); return o; } catch (e) { sql.exec('ROLLBACK'); throw e; } } };
const env = { DB, ADMIN_PASSWORD: 'x', MASTER_USERS: 'Boss' };
const call = async (path, method = 'GET', data, token) => {
  const res = await worker.fetch(new Request('https://api.test' + path, { method, headers: { Origin: 'https://everestpokerroom.com', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, ...(data ? { body: JSON.stringify(data) } : {}) }), env);
  return { status: res.status, body: await res.json() };
};
sql.exec(await staffSql(['Boss:boss-pass', 'Maria:maria-pass:staff', 'Ana:ana-pass:admin', 'Sen:sen-pass:senior']));
const tok = async (u, p) => (await call('/login', 'POST', { username: u, password: p })).body.token;
const boss = await tok('Boss', 'boss-pass'), maria = await tok('Maria', 'maria-pass'), ana = await tok('Ana', 'ana-pass'), sen = await tok('Sen', 'sen-pass');
const doc = (t, kind, id, data, op = 'set', extra = {}) => call('/staffing/doc', 'POST', { kind, id, op, data, ...extra }, t);

assert.equal((await call('/staffing?from=2026-12-01&to=2026-12-07')).status, 401, 'sign-in required');
let r = await call('/staffing?from=2026-12-01&to=2026-12-07', 'GET', null, maria);
assert.equal(r.status, 200); assert.deepEqual(r.body.people, []); assert.equal(r.body.settings, null);
assert.equal((await call('/staffing?from=2026-12-07&to=2026-12-01', 'GET', null, maria)).status, 400);

// Tip roster from the cage.
sql.prepare("INSERT INTO cage_docs(coll,id,data,deleted,version,rev,updated,updated_by) VALUES('config','settings',?,0,1,1,0,'x')")
  .run(JSON.stringify({ tipStaff: { pool: [['Dealer', ['Wilmer', 'Ysay']]], personal: [['Floor Manager', ['Cey']], ['Service (FnB)', ['Shout', 'Oliver']], ['Cage', ['Jhianna']]] } }));

// Only managers change people, templates, settings and plans.
assert.equal((await doc(maria, 'person', 'wilmer', { name: 'Wilmer', roles: ['dealer'] })).status, 403);
assert.equal((await doc(sen, 'person', 'wilmer', { name: 'Wilmer', roles: ['dealer'] })).status, 403, 'senior dealer read only');
for (const [id, name, roles] of [['wilmer', 'Wilmer', ['dealer']], ['ysay', 'Ysay', ['dealer']], ['cey', 'Cey', ['floor', 'reception']], ['shout', 'Shout', ['service']], ['jhianna', 'Jhianna', ['cage', 'reception']]])
  assert.equal((await doc(ana, 'person', id, { name, roles, status: 'active' })).status, 200);
// Only the owner adds or deletes a shift; a manager may edit one that exists.
assert.equal((await doc(ana, 'template', 'N', { name: 'Night', start: '18:00', end: '02:00', tables: 1, need: { floor: 1 } })).status, 403, 'manager cannot add a shift');
assert.equal((await doc(boss, 'template', 'N', { name: 'Night', start: '18:00', end: '02:00', tables: 1, need: { floor: 1 } })).status, 200);
assert.equal((await doc(ana, 'template', 'N', { name: 'Night', start: '18:00', end: '02:00', tables: 1, need: { floor: 1 } }, 'set', { ifVersion: 1 })).status, 200, 'manager can edit');
assert.equal((await doc(ana, 'template', 'N', null, 'delete')).status, 403, 'manager cannot delete a shift');
assert.equal((await doc(ana, 'person', 'bad id', { name: 'x' })).status, 400);
assert.equal((await doc(ana, 'day', 'notaday', { type: 'regular' })).status, 400);

// Version check.
assert.equal((await doc(ana, 'person', 'wilmer', { name: 'Wilmer', roles: ['dealer', 'floor'] }, 'set', { ifVersion: 7 })).status, 409);
assert.equal((await doc(ana, 'person', 'wilmer', { name: 'Wilmer', roles: ['dealer', 'floor'] }, 'set', { ifVersion: 1 })).status, 200);

// Tip sync is off until a manager turns it on.
r = await doc(ana, 'day', '2026-12-07', { type: 'regular', shifts: [{ tpl: 'N', assign: { floor: ['Cey'] } }] });
assert.equal(r.body.tips.synced, false); assert.equal(sql.prepare("SELECT COUNT(*) n FROM cage_docs WHERE coll='shifts'").get().n, 0, 'nothing written while off');
assert.equal((await doc(ana, 'settings', 'main', { tipSync: true })).status, 200);
// A day plan goes to the cage tip schedule: Oliver is on the roster but not in the directory → untouched (not marked off).
r = await doc(ana, 'day', '2026-12-08', { type: 'regular', shifts: [{ tpl: 'N', assign: { floor: ['Cey'], dealer: ['Wilmer'], service: ['Shout'] } }] });
assert.equal(r.status, 200); assert.equal(r.body.tips.synced, true);
let tipDay = JSON.parse(sql.prepare("SELECT data FROM cage_docs WHERE coll='shifts' AND id='2026-12-08'").get().data);
assert.deepEqual(tipDay.off.sort(), ['Jhianna', 'Ysay']);
assert.equal(tipDay.shift.Wilmer, '18-02'); assert.equal(tipDay.src, 'staffing');
assert.ok(!tipDay.off.includes('Oliver'), 'unknown to the directory: left as working');
const rev1 = sql.prepare('SELECT rev FROM cage_meta').get().rev;
assert.ok(rev1 > 0, 'cage rev moves so the cage page picks it up');

// Attendance: any staff can mark; absent goes to the cage as absent, apart from days off.
r = await doc(maria, 'attend', '2026-12-08', { marks: { Shout: { status: 'absent' }, Cey: { status: 'present', in: '17:55' } } });
assert.equal(r.status, 200); assert.equal(r.body.tips.synced, true);
tipDay = JSON.parse(sql.prepare("SELECT data FROM cage_docs WHERE coll='shifts' AND id='2026-12-08'").get().data);
assert.deepEqual(tipDay.absent, ['Shout']); assert.ok(!tipDay.off.includes('Shout'));
assert.deepEqual(tipDay.acting, {}, 'Cey is the Floor group');
// Acting Floor: Cey off, Wilmer planned as Floor → acting Floor Manager for tips.
r = await doc(ana, 'day', '2026-12-10', { type: 'regular', shifts: [{ tpl: 'N', assign: { floor: ['Wilmer'], dealer: ['Ysay'] } }] });
tipDay = JSON.parse(sql.prepare("SELECT data FROM cage_docs WHERE coll='shifts' AND id='2026-12-10'").get().data);
assert.deepEqual(tipDay.acting, { Wilmer: 'Floor Manager' }); assert.ok(tipDay.off.includes('Cey'));
assert.equal((await doc(sen, 'attend', '2026-12-08', { marks: {} })).status, 403, 'senior dealer read only');

// Closed day: everyone the directory knows is off.
await doc(ana, 'day', '2026-12-09', { type: 'closed', shifts: [] });
tipDay = JSON.parse(sql.prepare("SELECT data FROM cage_docs WHERE coll='shifts' AND id='2026-12-09'").get().data);
assert.deepEqual(tipDay.off.sort(), ['Cey', 'Jhianna', 'Shout', 'Wilmer', 'Ysay']);

// Leave: staff ask (always pending), a manager decides, staff cannot approve their own.
r = await doc(maria, 'leave', 'L1', { name: 'Ysay', from: '2026-12-10', to: '2026-12-11', status: 'approved', reason: 'family' });
assert.equal(r.status, 200);
r = await call('/staffing?from=2026-12-01&to=2026-12-31', 'GET', null, maria);
let L = r.body.leaves.find((l) => l.id === 'L1');
assert.equal(L.status, 'pending'); assert.equal(L.requestedBy, 'Maria');
assert.equal((await doc(maria, 'leave', 'L1', { ...L, status: 'approved' })).status, 403);
assert.equal((await doc(boss, 'leave', 'L1', { ...L, status: 'approved' })).status, 200);
L = (await call('/staffing?from=2026-12-01&to=2026-12-31', 'GET', null, maria)).body.leaves.find((l) => l.id === 'L1');
assert.equal(L.status, 'approved'); assert.equal(L.decidedBy, 'Boss'); assert.equal(L.requestedBy, 'Maria');
assert.equal((await doc(maria, 'leave', 'L1', null, 'delete')).status, 403, 'decided leave: only a manager removes');
assert.equal((await doc(maria, 'leave', 'L2', { name: 'X', from: '2026-12-12', to: '2026-12-11' })).status, 400);
await doc(maria, 'leave', 'L3', { name: 'Shout', from: '2026-12-12', to: '2026-12-12' });
assert.equal((await doc(maria, 'leave', 'L3', null, 'delete')).status, 200, 'withdraw own pending');

// Range read returns days and attendance; audit kept.
r = await call('/staffing?from=2026-12-01&to=2026-12-31', 'GET', null, sen);
assert.equal(r.status, 200); assert.equal(r.body.days.length, 4); assert.equal(r.body.attend.length, 1); assert.equal(r.body.people.length, 5);
assert.deepEqual(r.body.tipRoster.map((g) => g.role), ['Dealer', 'Floor Manager', 'Service (FnB)', 'Cage']);
assert.ok(sql.prepare("SELECT COUNT(*) n FROM audit_log WHERE action LIKE 'staffing.%'").get().n >= 8);

// Stats: table hours per business day (10:00 → 10:00 Manila) and tables open by weekday/hour.
const t = (iso) => Date.parse(iso) / 1000; // ISO with +08:00
sql.prepare('INSERT INTO table_runs(run_key,table_name,opened_at,closed_at) VALUES(?,?,?,?)').run('a', 'T1', t('2026-12-01T18:00:00+08:00'), t('2026-12-02T02:00:00+08:00'));
sql.prepare('INSERT INTO table_runs(run_key,table_name,opened_at,closed_at) VALUES(?,?,?,?)').run('b', 'T2', t('2026-12-01T20:00:00+08:00'), t('2026-12-01T23:00:00+08:00'));
r = await call('/staffing/stats?from=2026-12-01&to=2026-12-02&weeks=1', 'GET', null, maria);
assert.equal(r.status, 200); assert.equal(r.body.tableHours['2026-12-01'], 11); assert.equal(r.body.tableHours['2026-12-02'], 0);
const tue = r.body.byWeekday[2]; // 2026-12-01 is a Tuesday; index 0 = 10:00
assert.equal(tue[8], 1, '18:30 one table'); assert.equal(tue[10], 2, '20:30 two tables'); assert.equal(tue[16], 0, '02:30 closed');

r = await call('/staffing/runs?day=2026-12-01', 'GET', null, maria);
assert.equal(r.status, 200); assert.deepEqual(r.body.runs.map((x) => x.table_name), ['T1', 'T2']); assert.equal(r.body.start, t('2026-12-01T10:00:00+08:00'));
assert.equal((await call('/staffing/runs?day=2026-12-02', 'GET', null, maria)).body.runs.length, 0, 'the 02:00 close belongs to the 1st');
// Tournament tables rebuilt from the tournament log (12/9-style wording).
{
  sql.prepare("INSERT INTO tourneys(id,name,day,status,config,created_at,updated_at) VALUES(50,'Freeroll','2026-12-01','running','{}',0,0)").run();
  const at = (hm) => t('2026-12-01T' + hm + ':00+08:00');
  const evs = [['13:01', 'seat', 'JONIE SENAPILO · Buy-in → T5 seat 1'], ['13:05', 'seat', 'Hee #EV-888888 · Buy-in → T5 seat 2'],
    ['14:23', 'bust', 'JONIE SENAPILO out · Level 3 (registration open)'], ['14:24', 'seat', 'JONIE SENAPILO · Re-Entry → T3 seat 5'],
    ['14:30', 'move', 'Moved: JONIE SENAPILO T3#5 → T5#1'], ['14:34', 'seat', 'Hee #EV-888888 · Re-Entry → T3 seat 5'],
    ['15:00', 'move', 'Table break T3: Hee T3#5 → T5#3'], ['16:00', 'bust', 'Hee out · 2nd · Level 9'], ['16:05', 'finish', 'Finished']];
  for (const [hm, k, d] of evs) sql.prepare('INSERT INTO tourney_events(tourney_id,at,kind,detail) VALUES(50,?,?,?)').run(at(hm), k, d);
  r = await call('/staffing/runs?day=2026-12-01', 'GET', null, maria);
  const tr = r.body.tourney.map((x) => `${x.table_name} ${new Date((x.opened_at + 8 * 3600) * 1000).toISOString().slice(11, 16)}-${new Date((x.closed_at + 8 * 3600) * 1000).toISOString().slice(11, 16)}`);
  assert.deepEqual(tr.sort(), ['T3 14:24-15:00', 'T5 13:01-16:05'].sort(), tr.join(', '));
  // A tournament typed in from paper is skipped.
  sql.prepare("INSERT INTO tourneys(id,name,day,status,config,created_at,updated_at) VALUES(51,'Paper','2026-12-01','finished','{}',0,0)").run();
  sql.prepare("INSERT INTO tourney_events(tourney_id,at,kind,detail) VALUES(51,?,'setup','Typed in from the paper sheet: 20 players')").run(at('23:00'));
  sql.prepare("INSERT INTO tourney_events(tourney_id,at,kind,detail) VALUES(51,?,'seat','X · Buy-in → T1 seat 1')").run(at('23:01'));
  assert.equal((await call('/staffing/runs?day=2026-12-01', 'GET', null, maria)).body.tourney.length, 2, 'T3 empty 4 min stays one run; paper tournament skipped');
}
console.log('PASS staffing: permissions, versions, day plan → tip schedule, attendance absent kept apart from days off, acting Floor, closed day, leave flow, range read, stats');
