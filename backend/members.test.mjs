import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import worker from './worker.mjs';
import { staffSql } from './create-staff.mjs';

// In-memory D1 stand-in built on node:sqlite.
const sql = new DatabaseSync(':memory:');
sql.exec(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'));
const stmt = (q) => { let args = []; return {
  bind(...v) { if (v.length > 100) throw new Error('D1 allows at most 100 bound parameters per query (got ' + v.length + ')'); args = v; return this; },
  async first() { return sql.prepare(q).get(...args) || null; },
  async all() { return { results: sql.prepare(q).all(...args) }; },
  async run() { const r = sql.prepare(q).run(...args); return { meta: { changes: Number(r.changes) } }; }
}; };
const DB = { prepare: stmt, async batch(list) { sql.exec('BEGIN'); try { const out = []; for (const s of list) out.push(await s.run()); sql.exec('COMMIT'); return out; } catch (e) { sql.exec('ROLLBACK'); throw e; } } };
const env = { DB, ADMIN_PASSWORD: 'test', MASTER_USERS: 'admin01' };
const call = async (path, method = 'GET', data, token) => {
  const res = await worker.fetch(new Request('https://api.test' + path, { method, headers: { Origin: 'https://everestpokerroom.com', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, ...(data ? { body: JSON.stringify(data) } : {}) }), env);
  return { status: res.status, body: await res.json() };
};
const manila = (ms) => new Date(ms + 8 * 3600e3).toISOString().slice(0, 19).replace('T', ' ');

assert.equal((await call('/members')).status, 401, 'member API needs login');
const { body: { token } } = await call('/login', 'POST', { username: 'admin01', password: 'test' });

// Groups are seeded.
const groups = (await call('/groups', 'GET', null, token)).body.groups;
assert.deepEqual(groups.map((g) => g.name), ['Hee', 'Dee', 'SK', 'Patrick', 'CHO', 'JOY', 'Marco', 'JIN pogi', 'A.A', 'In-House']);
assert.equal(groups.find((g) => g.id === 'hee').label, 'Primary Junket Operator'); assert.equal(groups.find((g) => g.id === 'marco').label, 'Agent'); assert.equal(groups.find((g) => g.id === 'joy').label, 'Junket Operator');
assert.equal(groups.find((g) => g.id === 'inhouse').owner, 'Marketing');

// Create members.
let r = await call('/members', 'POST', { surname: 'Chen', family_name: 'Wei-Lun', nickname: 'Wei', group_id: 'hee', staff: 'Maria' }, token);
assert.equal(r.status, 200); assert.equal(r.body.member_no, 'EV-000001');
r = await call('/members', 'POST', { nickname: 'Tiger', staff: 'Maria' }, token);
assert.equal(r.body.member_no, 'EV-000002');
assert.equal((await call('/members', 'POST', { nickname: 'x', group_id: 'nope' }, token)).status, 400);

// Import from the Google Sheet export.
r = await call('/members/import', 'POST', { staff: 'K. Lim', rows: [
  { surname: 'Kim', family_name: 'Min-jun', nickname: 'MJ', passport_id: 'M1234567', group: 'Dee' },
  { surname: 'Kim', family_name: 'Again', passport_id: 'M1234567' },
  { email: 'no-name@example.com' },
  { member_no: 'EV-000900', surname: 'Old', family_name: 'Member', group: 'Nobody' }
] }, token);
assert.equal(r.body.created, 2); assert.equal(r.body.skipped, 1); assert.equal(r.body.errors.length, 2);
const mj = (await call('/members?q=MJ', 'GET', null, token)).body.members[0];
assert.equal(mj.group_name, 'Dee'); assert.equal(mj.passport_last4, '4567'); assert.ok(!('passport_id' in mj), 'full passport never leaves the API');
assert.equal((await call('/members?group=unassigned', 'GET', null, token)).body.total, 2);

// PPM save copies finished sessions into play time, matched by member number or nickname.
const past = '2026-10-01 19:00:00', pastEnd = '2026-10-01 23:30:00';
const seats = () => Array.from({ length: 9 }, (_, j) => ({ id: j + 1, status: 'idle', memberId: '' }));
const tables = Array.from({ length: 4 }, (_, i) => ({ id: i + 1, name: ['T1', 'T2', 'T3', 'T5'][i], isRunning: i === 0, blinds: '50 / 100', gameType: 'NLH', seats: seats(), sessions: [] }));
tables[0].sessions = [
  { date: '2026-10-01', tableId: 1, tableName: 'T1', seatId: 1, memberId: 'EV-000001', startTime: past, endTime: pastEnd, activeSeconds: 14400, restSeconds: 1800, durationHMS: '04:00:00', buyInDisplay: '20000', buyInAmount: 20000, transferNote: null },
  { date: '2026-10-01', tableId: 1, tableName: 'T1', seatId: 2, memberId: 'mj', startTime: past, endTime: pastEnd, activeSeconds: 7200, restSeconds: 0, durationHMS: '02:00:00', buyInDisplay: '5000', buyInAmount: 5000, transferNote: null },
  { date: '2026-10-01', tableId: 1, tableName: 'T1', seatId: 3, memberId: 'Walkin Bob', startTime: past, endTime: pastEnd, activeSeconds: 3600, restSeconds: 0, durationHMS: '01:00:00', buyInDisplay: '3000', buyInAmount: 3000, transferNote: null }
];
let ppm = await call('/ppm', 'PUT', { version: 0, tables }, token);
assert.equal(ppm.status, 200);
let chen = (await call('/members/EV-000001', 'GET', null, token)).body;
assert.equal(chen.sessions.length, 1); assert.equal(chen.sessions[0].group_id, 'hee'); assert.equal(chen.sessions[0].blinds, '50 / 100'); assert.equal(chen.sessions[0].buy_in, 20000);
assert.equal(chen.stats.all.secs, 14400);
// Saving again does not duplicate.
ppm = await call('/ppm', 'PUT', { version: 1, tables }, token);
assert.equal((await call('/members/EV-000001', 'GET', null, token)).body.sessions.length, 1);

// Change group: the whole history moves to JOY, and later hours go to JOY too.
assert.equal((await call('/members/EV-000001/group', 'POST', { group_id: 'joy', staff: 'K. Lim', note: 'Host request' }, token)).status, 200);
const later = Date.now() + 60e3;
tables[0].sessions.push({ date: 'x', tableId: 1, tableName: 'T1', seatId: 4, memberId: 'EV-000001', startTime: manila(later), endTime: manila(later + 3600e3), activeSeconds: 3000, restSeconds: 600, buyInAmount: 10000, transferNote: null });
ppm = await call('/ppm', 'PUT', { version: 2, tables }, token);
chen = (await call('/members/EV-000001', 'GET', null, token)).body;
assert.deepEqual(chen.sessions.map((s) => s.group_id).sort(), ['joy', 'joy']);
assert.equal(chen.group_history[0].group_name, 'JOY'); assert.equal(chen.group_history.length, 1);

// Rewards: charged to the member's group (history moved to JOY), voided not deleted.
assert.equal((await call('/members/EV-000001/rewards', 'POST', { type: 'hotel', amount: 6500, detail: 'Midori 1 night', recorded_by: 'Maria', approved_by: 'K. Lim', date: '2026-10-05' }, token)).status, 200);
assert.equal((await call('/members/EV-000001/rewards', 'POST', { type: 'promo_cash', amount: 5000, recorded_by: 'Maria' }, token)).status, 200);
assert.equal((await call('/members/EV-000001/rewards', 'POST', { type: 'reward_code', amount: 1, recorded_by: 'Maria' }, token)).status, 400);
assert.equal((await call('/members/EV-000001/rewards', 'POST', { type: 'promo_cash', amount: 10.5, recorded_by: 'Maria' }, token)).status, 400);
chen = (await call('/members/EV-000001', 'GET', null, token)).body;
const hotel = chen.rewards.find((x) => x.type === 'hotel'), cash = chen.rewards.find((x) => x.type === 'promo_cash');
assert.equal(hotel.group_id, 'joy'); assert.equal(cash.group_id, 'joy');
assert.equal(chen.stats.all.rewards, 11500);
assert.equal((await call(`/rewards/${cash.id}/void`, 'POST', { staff: 'K. Lim' }, token)).status, 400, 'reason required');
assert.equal((await call(`/rewards/${cash.id}/void`, 'POST', { staff: 'K. Lim', reason: 'Entered twice' }, token)).status, 200);
chen = (await call('/members/EV-000001', 'GET', null, token)).body;
assert.equal(chen.stats.all.rewards, 6500); assert.ok(chen.rewards.find((x) => x.id === cash.id).voided);

// Group summary for a date range.
let sum = (await call('/groups/summary?from=2026-09-01&to=2027-12-31', 'GET', null, token)).body;
const hee = sum.groups.find((g) => g.id === 'hee'), joy = sum.groups.find((g) => g.id === 'joy'), dee = sum.groups.find((g) => g.id === 'dee');
assert.equal(hee ? hee.seconds : 0, 0); assert.equal(joy.seconds, 17400); assert.equal(dee.seconds, 7200);
assert.equal(joy.players[0].moved_to, null);
assert.equal(joy.rewards, 6500); assert.equal(sum.unmatched_sessions, 1); assert.equal(sum.unmatched_seconds, 3600);
// Agent report: one agent's players, this month and last, hours by game level.
{
  const ar = (await call('/groups/joy/report', 'GET', null, token)).body;
  assert.equal(ar.agent.name, 'JOY'); assert.equal(ar.months.this.month, ar.months.this.from.slice(0, 7));
  let total = 0;
  for (let y = 2026, mo = 9; y < 2028; mo === 12 ? (y++, mo = 1) : mo++) {
    const r = (await call(`/groups/joy/report?month=${y}-${String(mo).padStart(2, '0')}`, 'GET', null, token)).body;
    total += r.totals.this.seconds;
    assert.ok(r.levels.every((l) => l.level === '50/100 NLH'));
    assert.equal(r.levels.reduce((s, l) => s + l.this, 0), r.totals.this.seconds);
    for (const p of r.players) for (const k of ['this', 'last']) assert.equal(p[k].levels.reduce((s, l) => s + l.seconds, 0), p[k].seconds);
    if (mo > 1 || y > 2026) assert.equal(r.months.last.month, `${mo === 1 ? y - 1 : y}-${String(mo === 1 ? 12 : mo - 1).padStart(2, '0')}`);
  }
  assert.equal(total, 17400, 'same hours as the summary');
  assert.equal((await call('/groups/nobody/report', 'GET', null, token)).status, 404);
  assert.equal((await call('/groups/joy/report?month=2020-01', 'GET', null, token)).body.totals.this.seconds, 0);
}

// Unmatched PPM names can be linked to a member afterwards.
const refs = (await call('/sessions/unmatched', 'GET', null, token)).body.refs;
assert.equal(refs[0].member_ref, 'Walkin Bob');
r = await call('/sessions/link', 'POST', { member_ref: 'Walkin Bob', member_no: 'EV-000002', staff: 'Maria' }, token);
assert.equal(r.status, 409); assert.equal(r.body.code, 'name_mismatch', 'Walkin Bob does not look like Tiger');
assert.equal((await call('/sessions/link', 'POST', { member_ref: 'Walkin Bob', member_no: 'EV-000002', staff: 'Maria', confirm: true }, token)).body.linked, 1);
assert.equal((await call('/sessions/unmatched', 'GET', null, token)).body.refs.length, 0);
// Tiger had no group when he played; his first group takes those hours.
assert.equal((await call('/members/EV-000002/group', 'POST', { group_id: 'sk', staff: 'K. Lim' }, token)).status, 200);
sum = (await call('/groups/summary?from=2026-09-01&to=2027-12-31', 'GET', null, token)).body;
assert.equal(sum.groups.find((g) => g.id === 'sk').seconds, 3600);

// Profile edits and audit trail.
assert.equal((await call('/members/EV-000001', 'PUT', { staff_notes: 'Prefers seat 1', status: 'active', staff: 'Maria' }, token)).status, 200);
assert.equal((await call('/members/EV-000001', 'PUT', { status: 'deleted', staff: 'Maria' }, token)).status, 400);
chen = (await call('/members/EV-000001', 'GET', null, token)).body;
assert.equal(chen.member.staff_notes, 'Prefers seat 1');
assert.ok(chen.audit.some((a) => a.action === 'member.group') && chen.audit.some((a) => a.action === 'reward.void'));

// Online registration is closed: the endpoint refuses and creates nothing.
{ const before = (await call('/members?limit=1', 'GET', null, token)).body.total;
  assert.equal((await call('/register', 'POST', { surname: 'Young', familyName: 'Player', birthday: '1990-05-05', agreedTerms: true, agreedAge: true, agreedPolicy: true })).status, 410);
  assert.equal((await call('/members?limit=1', 'GET', null, token)).body.total, before); }

// Search for the PPM autocomplete.
const hits = (await call('/members?q=wei&limit=8', 'GET', null, token)).body.members;
assert.equal(hits[0].member_no, 'EV-000001');
assert.equal((await call('/members/EV-999999', 'GET', null, token)).status, 404);


// Staff accounts: each person signs in with their own name; the log records who did what.
assert.equal((await call('/me', 'GET', null, token)).body.user, 'admin01');
sql.exec(await staffSql(['ADMIN01:secret-admin', 'Geraldine:secret-g', 'Joy:secret-j']));
assert.ok(!JSON.stringify(sql.prepare('SELECT * FROM staff').all()).includes('secret-g'), 'no plain-text passwords');
assert.equal((await call('/login', 'POST', { username: 'admin01', password: 'test' })).status, 401, 'old shared password stops once ADMIN01 exists');
assert.equal((await call('/login', 'POST', { username: 'Geraldine', password: 'wrong' })).status, 401);
assert.equal((await call('/login', 'POST', { username: 'admin01', password: 'secret-admin' })).status, 200, 'usernames are not case sensitive');
const g = (await call('/login', 'POST', { username: 'geraldine', password: 'secret-g' })).body;
assert.equal(g.user, 'Geraldine');
assert.equal((await call('/me', 'GET', null, g.token)).body.user, 'Geraldine');
assert.equal((await call('/members/EV-000001', 'PUT', { staff_notes: 'Regular on Fridays', staff: 'Someone else' }, g.token)).status, 200);
chen = (await call('/members/EV-000001', 'GET', null, g.token)).body;
assert.equal(chen.audit[0].actor, 'Geraldine', 'log shows the signed-in person, not a typed name');
// Managers approve and edit promotions and ask for group changes; voids, suspensions and accounts are master only.
assert.equal((await call('/members/EV-000001/group', 'POST', { group_id: 'dee' }, g.token)).status, 400, 'a manager must give a reason');
assert.equal((await call('/members/EV-000001/group', 'POST', { group_id: 'dee', note: 'test' }, g.token)).body.requested, true, 'a manager only asks');
assert.equal((await call('/members/EV-000001', 'GET', null, g.token)).body.member.group_id, 'joy', 'nothing moved yet');
assert.equal((await call('/members/import', 'POST', { rows: [] }, g.token)).status, 200, 'managers can import');
assert.equal((await call('/members/EV-000001', 'PUT', { status: 'suspended' }, g.token)).status, 403);
assert.equal((await call('/staff', 'GET', null, g.token)).status, 403);
assert.equal((await call('/me', 'GET', null, token)).body.role, 'master');
assert.equal((await call('/logout', 'POST', {}, g.token)).status, 200);
assert.equal((await call('/me', 'GET', null, g.token)).status, 401);
sql.exec("UPDATE staff SET active=0 WHERE username='Joy'");
assert.equal((await call('/login', 'POST', { username: 'Joy', password: 'secret-j' })).status, 401, 'disabled account cannot sign in');

// Two levels: staff record, managers approve and make the big changes.
sql.exec(await staffSql(['Maria:secret-m:staff']));
const maria = (await call('/login', 'POST', { username: 'maria', password: 'secret-m' })).body;
assert.equal(maria.role, 'staff'); assert.equal((await call('/me', 'GET', null, maria.token)).body.role, 'staff');
const boss = (await call('/login', 'POST', { username: 'ADMIN01', password: 'secret-admin' })).body;
assert.equal(boss.role, 'master');
const before = (await call('/members/EV-000001', 'GET', null, boss.token)).body.stats.all.rewards;
assert.equal((await call('/members/EV-000001/rewards', 'POST', { type: 'hotel', amount: 4000, detail: 'Midori 1 night', recorded_by: 'Maria' }, maria.token)).status, 403, 'staff record rewards at the Cage');
r = await call('/rewards/issue', 'POST', { member_no: 'EV-000001', type: 'rakeback', amount: 4000, detail: 'Paid at the cage' }, maria.token);
assert.equal(r.status, 200); assert.equal(r.body.approved, false);
chen = (await call('/members/EV-000001', 'GET', null, boss.token)).body;
assert.equal(chen.stats.all.rewards, before, 'pending reward not in cost yet'); assert.equal(chen.stats.all.rewards_pending, 4000);
const pend = (await call('/rewards/pending', 'GET', null, maria.token)).body.rewards;
assert.equal(pend.length, 1); assert.equal(pend[0].member_no, 'EV-000001');
assert.equal((await call(`/rewards/${pend[0].id}/approve`, 'POST', {}, maria.token)).status, 403);
assert.equal((await call(`/rewards/${pend[0].id}/void`, 'POST', { reason: 'x' }, maria.token)).status, 403);
assert.equal((await call('/members/EV-000001/group', 'POST', { group_id: 'dee' }, maria.token)).status, 403);
assert.equal((await call('/members/import', 'POST', { rows: [] }, maria.token)).status, 403);
assert.equal((await call('/members/EV-000001', 'PUT', { status: 'banned' }, maria.token)).status, 403);
assert.equal((await call('/members/EV-000001', 'PUT', { staff_notes: 'Seat 9 today', status: 'active' }, maria.token)).status, 200, 'staff can edit notes');
assert.equal((await call('/members', 'POST', { nickname: 'Walk-in Ana' }, maria.token)).status, 200, 'staff can add members');
assert.equal((await call(`/rewards/${pend[0].id}/approve`, 'POST', {}, boss.token)).status, 200);
chen = (await call('/members/EV-000001', 'GET', null, boss.token)).body;
assert.equal(chen.stats.all.rewards, before + 4000); assert.equal(chen.stats.all.rewards_pending, 0);
assert.equal(chen.rewards.find((x) => x.id === pend[0].id).approved_by, 'ADMIN01');
r = await call('/members/EV-000001/rewards', 'POST', { type: 'promo_chip', amount: 1000, recorded_by: 'ADMIN01' }, boss.token);
assert.equal(r.body.approved, true, 'manager entries are approved at once');

// Photos: staff upload a small image, it shows on the profile and in the member's own app.
const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
assert.equal((await call('/members/EV-000001/photo', 'PUT', { data: 'data:text/html;base64,PHNjcmlwdD4=' }, maria.token)).status, 400);
assert.equal((await call('/members/EV-000001/photo', 'PUT', { data: 'data:image/png;base64,' + 'A'.repeat(700000) }, maria.token)).status, 413);
assert.equal((await call('/members/EV-000001/photo', 'PUT', { data: png }, maria.token)).status, 200);
assert.equal((await call('/members/EV-000001', 'GET', null, maria.token)).body.member.has_photo, true);
assert.equal((await call('/members/EV-000001/photo', 'GET', null, maria.token)).body.data, png);
assert.equal((await call('/members?q=EV-000001', 'GET', null, maria.token)).body.members[0].has_photo, true);
assert.equal((await call('/members/EV-000001/photo/remove', 'POST', {}, maria.token)).status, 200);
assert.equal((await call('/members/EV-000001/photo', 'GET', null, maria.token)).status, 404);

// Staff accounts from the console: managers only; new accounts sign in; disabling signs out.
assert.equal((await call('/staff', 'GET', null, maria.token)).status, 403);
assert.equal((await call('/staff', 'POST', { username: 'Rina', password: '123', role: 'staff' }, boss.token)).status, 400);
assert.equal((await call('/staff', 'POST', { username: 'Rina', password: 'rina-pass', role: 'staff' }, boss.token)).status, 200);
assert.equal((await call('/staff', 'POST', { username: 'rina', password: 'rina-pass' }, boss.token)).status, 409);
const rina = (await call('/login', 'POST', { username: 'Rina', password: 'rina-pass' })).body;
assert.equal(rina.role, 'staff');
assert.equal((await call('/staff/Rina', 'PUT', { role: 'admin' }, boss.token)).status, 200);
assert.equal((await call('/me', 'GET', null, rina.token)).body.role, 'admin', 'role change applies at once');
assert.equal((await call('/staff/Rina', 'PUT', { active: false }, boss.token)).status, 200);
assert.equal((await call('/me', 'GET', null, rina.token)).status, 401, 'disabled account is signed out');
assert.equal((await call('/login', 'POST', { username: 'Rina', password: 'rina-pass' })).status, 401);
assert.equal((await call('/staff/ADMIN01', 'PUT', { active: false }, boss.token)).status, 400, 'cannot disable yourself');
assert.equal((await call('/staff/Joy', 'PUT', { active: true, password: 'new-joy-pass' }, boss.token)).status, 200);
assert.equal((await call('/login', 'POST', { username: 'joy', password: 'new-joy-pass' })).status, 200);
const staffList = (await call('/staff', 'GET', null, boss.token)).body.staff;
assert.ok(staffList.length >= 5 && !JSON.stringify(staffList).includes('pw_hash'));
assert.equal(staffList.find((x) => x.username === 'ADMIN01').role, 'master');
assert.equal((await call('/staff/ADMIN01', 'PUT', { role: 'staff' }, boss.token)).status, 400, 'master is fixed in settings');
assert.equal((await call('/staff/ADMIN01/delete', 'POST', {}, boss.token)).status, 400, 'master cannot be deleted');
assert.equal((await call('/staff/Rina/delete', 'POST', {}, maria.token)).status, 403);
assert.equal((await call('/staff/Rina/delete', 'POST', {}, boss.token)).status, 200);
assert.ok(!(await call('/staff', 'GET', null, boss.token)).body.staff.some((x) => x.username === 'Rina'));
assert.equal((await call('/login', 'POST', { username: 'Rina', password: 'rina-pass' })).status, 401);
const geraldine = (await call('/login', 'POST', { username: 'Geraldine', password: 'secret-g' })).body;
r = await call('/rewards/issue', 'POST', { member_no: 'EV-000001', type: 'rakeback', amount: 100, detail: 'Paid at the cage' }, maria.token);
const pid = (await call('/rewards/pending', 'GET', null, geraldine.token)).body.rewards[0].id;
assert.equal((await call(`/rewards/${pid}/void`, 'POST', { reason: 'x' }, geraldine.token)).status, 403, 'managers cannot void');
assert.equal((await call(`/rewards/${pid}/approve`, 'POST', {}, geraldine.token)).status, 200, 'managers approve');

// Master can change a member number; records stay, the old number still works in PPM.
assert.equal((await call('/members/EV-000002/number', 'POST', { member_no: 'VIP-007' }, geraldine.token)).status, 403);
assert.equal((await call('/members/EV-000002/number', 'POST', { member_no: 'EV-000001' }, boss.token)).status, 409);
assert.equal((await call('/members/EV-000002/number', 'POST', { member_no: 'bad no!' }, boss.token)).status, 400);
const tigerBefore = (await call('/members/EV-000002', 'GET', null, boss.token)).body;
r = await call('/members/EV-000002/number', 'POST', { member_no: 'vip-007' }, boss.token);
assert.equal(r.status, 200); assert.equal(r.body.member_no, 'VIP-007');
const tigerAfter = (await call('/members/VIP-007', 'GET', null, boss.token)).body;
assert.equal(tigerAfter.stats.all.secs, tigerBefore.stats.all.secs, 'play time stays');
assert.equal(tigerAfter.group_history.length, tigerBefore.group_history.length);
assert.equal((await call('/members/EV-000002', 'GET', null, boss.token)).body.moved_to, 'VIP-007');
assert.ok(tigerAfter.audit.some((a) => a.action === 'member.number' && a.detail === 'EV-000002 → VIP-007'));
assert.equal((await call('/members', 'POST', { nickname: 'Copycat', member_no: 'EV-000002' }, maria.token)).status, 409, 'retired numbers are not reused by staff');
const fresh = (await call('/members', 'POST', { nickname: 'Fresh' }, boss.token)).body.member_no;
assert.notEqual(fresh, 'EV-000002');

// Six digits are enough: EV- is added automatically everywhere.
r = await call('/members', 'POST', { nickname: 'Six', member_no: '444444' }, boss.token);
assert.equal(r.body.member_no, 'EV-444444');
assert.equal((await call('/members', 'POST', { nickname: 'Dup', member_no: 'ev444444' }, boss.token)).status, 409);
assert.equal((await call('/members/444444', 'GET', null, boss.token)).body.member.nickname, 'Six');
assert.equal((await call('/members?q=444444', 'GET', null, boss.token)).body.members[0].member_no, 'EV-444444');
const t2 = structuredClone(tables); t2[0].sessions = [{ seatId: 5, memberId: 'Bob 6', startTime: '2026-10-30 21:30:00', endTime: '2026-10-30 23:30:00', activeSeconds: 7200, restSeconds: 0, buyInAmount: 1000 },
  { seatId: 6, memberId: '444444', startTime: '2026-10-30 20:00:00', endTime: '2026-10-30 21:00:00', activeSeconds: 3600, restSeconds: 0, buyInAmount: 1000 },
  { seatId: 7, memberId: 'Six (444444)', startTime: '2026-10-30 18:00:00', endTime: '2026-10-30 18:30:00', activeSeconds: 1800, restSeconds: 0, buyInAmount: 1000 }];
const ppmNow = (await call('/ppm', 'GET', null, boss.token)).body;
assert.equal((await call('/ppm', 'PUT', { version: ppmNow.version, tables: t2 }, boss.token)).status, 200);
assert.equal((await call('/members/EV-444444', 'GET', null, boss.token)).body.stats.all.secs, 5400, 'PPM seat typed as six digits, or picked as "Six (444444)", matches');
assert.equal((await call('/sessions/link', 'POST', { member_ref: 'Bob 6', member_no: '444444', confirm: true }, boss.token)).body.linked, 1, 'unmatched names link by six digits');

// Players still at the table: listed in Unmatched, can be linked before they leave.
let ppmLive = (await call('/ppm', 'GET', null, boss.token)).body;
const t3 = structuredClone(ppmLive.tables);
t3[1].isRunning = true;
t3[1].seats[0] = { ...t3[1].seats[0], status: 'seated', memberId: 'ELLY', sessionStart: '2026-11-02 18:24:42', activeSeconds: 600, restSeconds: 0, lastActiveStart: Date.now() - 60000, buyInAmount: 10000 };
t3[1].seats[1] = { ...t3[1].seats[1], status: 'rest', memberId: '444444', sessionStart: '2026-11-02 19:00:00', activeSeconds: 100, restSeconds: 50, lastActiveStart: null, buyInAmount: 5000 };
assert.equal((await call('/ppm', 'PUT', { version: ppmLive.version, tables: t3 }, boss.token)).status, 200);
let um = (await call('/sessions/unmatched', 'GET', null, maria.token)).body;
assert.equal(um.seated.length, 2, 'every seated player is listed');
assert.equal(um.seated[0].ref, 'ELLY', 'unmatched first'); assert.equal(um.seated[0].auto, null);
assert.equal(um.seated[1].auto.member_no, 'EV-444444', 'typed 444444 shows its automatic match');
const sixNow = (await call('/members/EV-444444', 'GET', null, boss.token)).body;
assert.equal(sixNow.playing.length, 1, 'seated member shows as playing now'); assert.equal(sixNow.playing[0].table, 'T2'); assert.equal(sixNow.playing[0].status, 'rest'); assert.equal(sixNow.playing[0].buy_in, 5000); assert.ok(um.seated[0].active_seconds >= 650);
// Guard: EV-444444 is already sitting at seat 2, so ELLY cannot be linked to that number.
r = await call('/sessions/link-seat', 'POST', { seat_key: um.seated[0].seat_key, member_no: '444444' }, maria.token);
assert.equal(r.status, 409); assert.equal(r.body.code, 'already_seated'); assert.match(r.body.error, /S2/);
assert.equal((await call('/members', 'POST', { nickname: 'Eleanor', surname: 'Wu', member_no: '777777' }, boss.token)).status, 200);
r = await call('/sessions/link-seat', 'POST', { seat_key: um.seated[0].seat_key, member_no: '777777' }, maria.token);
assert.equal(r.body.code, 'name_mismatch', 'ELLY vs Eleanor asks for confirmation');
assert.equal((await call('/sessions/link-seat', 'POST', { seat_key: um.seated[0].seat_key, member_no: '777777', confirm: true }, maria.token)).body.member_no, 'EV-777777');
um = (await call('/sessions/unmatched', 'GET', null, maria.token)).body;
assert.equal(um.seated[0].linked.member_no, 'EV-777777');
// A wrong seat link can be changed.
assert.equal((await call('/sessions/unlink-seat', 'POST', { seat_key: um.seated[0].seat_key }, maria.token)).status, 200);
assert.equal((await call('/sessions/unmatched', 'GET', null, maria.token)).body.seated[0].linked, null);
await call('/sessions/link-seat', 'POST', { seat_key: um.seated[0].seat_key, member_no: '777777', confirm: true }, maria.token);

// A wrong automatic match can be overridden by a staff link.
um = (await call('/sessions/unmatched', 'GET', null, maria.token)).body;
const autoSeat = um.seated.find((x) => x.auto);
assert.equal((await call('/members', 'POST', { nickname: 'Real Owner', member_no: '888888' }, boss.token)).status, 200);
assert.equal((await call('/sessions/link-seat', 'POST', { seat_key: autoSeat.seat_key, member_no: '888888', confirm: true }, maria.token)).status, 200);
um = (await call('/sessions/unmatched', 'GET', null, maria.token)).body;
assert.equal(um.seated.find((x) => x.seat_key === autoSeat.seat_key).linked.member_no, 'EV-888888');
await call('/sessions/unlink-seat', 'POST', { seat_key: autoSeat.seat_key }, maria.token);
const before6 = (await call('/members/EV-777777', 'GET', null, boss.token)).body.stats.all.secs;
ppmLive = (await call('/ppm', 'GET', null, boss.token)).body;
const t4 = structuredClone(ppmLive.tables);
t4[1].sessions = [...(t4[1].sessions || []), { seatId: 1, memberId: 'ELLY', startTime: '2026-11-02 18:24:42', endTime: '2026-11-02 21:00:00', activeSeconds: 9000, restSeconds: 0, buyInAmount: 10000 }];
t4[1].seats[0] = { ...t4[1].seats[0], status: 'idle', memberId: '', sessionStart: null };
assert.equal((await call('/ppm', 'PUT', { version: ppmLive.version, tables: t4 }, boss.token)).status, 200);
const ev7 = (await call('/members/EV-777777', 'GET', null, boss.token)).body;
// Before leaving, the member page already showed the game in progress (time so far); after leaving it is one finished 9000 s session.
assert.ok(before6 > 0, 'game in progress shows on the member page');
assert.equal(ev7.stats.all.secs, 9000, 'hours go to the linked member when the player leaves'); assert.equal(ev7.stats.all.sessions, 1, 'the live game became one finished session');
// Master can undo a wrong link on a finished session; it returns to Unmatched.
assert.equal((await call(`/sessions/${ev7.sessions[0].id}/unlink`, 'POST', {}, maria.token)).status, 403);
assert.equal((await call(`/sessions/${ev7.sessions[0].id}/unlink`, 'POST', {}, boss.token)).status, 200);
assert.ok((await call('/sessions/unmatched', 'GET', null, maria.token)).body.refs.some((x) => x.member_ref === 'ELLY'));
// Overlap guard on finished sessions: EV-444444 played 18:24–21:00? no; Six played Bob 6 on 30 Oct 20–22, so 'ELLY' (2 Nov) is fine, but a clash is refused.
const t5 = structuredClone((await call('/ppm', 'GET', null, boss.token)).body);
t5.tables[2].sessions = [{ seatId: 3, memberId: 'Ghost', startTime: '2026-10-30 20:30:00', endTime: '2026-10-30 21:30:00', activeSeconds: 3600, restSeconds: 0, buyInAmount: 0 }];
await call('/ppm', 'PUT', { version: t5.version, tables: t5.tables }, boss.token);
r = await call('/sessions/link', 'POST', { member_ref: 'Ghost', member_no: '444444', confirm: true }, boss.token);
assert.equal(r.status, 409); assert.equal(r.body.code, 'overlap');
await call('/sessions/link', 'POST', { member_ref: 'ELLY', member_no: '777777', confirm: true }, boss.token);
assert.ok(!(await call('/sessions/unmatched', 'GET', null, maria.token)).body.refs.some((x) => x.member_ref === 'ELLY'));
// Master may give a retired number to someone else to fix a mistake; staff may not.
assert.equal((await call('/members/EV-444444/number', 'POST', { member_no: '444445' }, boss.token)).status, 200);
assert.equal((await call('/members', 'POST', { nickname: 'Fix', member_no: '444444' }, maria.token)).status, 409);
assert.equal((await call('/members', 'POST', { nickname: 'Fix', member_no: '444444' }, boss.token)).status, 200);
assert.equal((await call('/members/EV-444445/number', 'POST', { member_no: '444444' }, boss.token)).status, 409, 'number now in use');
assert.equal((await call('/members/EV-444445/number', 'POST', { member_no: 'bad no!' }, boss.token)).status, 400);
await call('/members/EV-444444/number', 'POST', { member_no: '444446' }, boss.token);
await call('/members/EV-444445/number', 'POST', { member_no: '444444' }, boss.token);

// Cash-out from PPM, History W/L, rest ratio data, manager corrections.
{
  const pp = (await call('/ppm', 'GET', null, boss.token)).body;
  const tt = structuredClone(pp.tables);
  tt[3].sessions = [
    { seatId: 1, memberId: '777777', startTime: '2026-10-20 20:00:00', endTime: '2026-10-20 23:00:00', activeSeconds: 9000, restSeconds: 1800, buyInAmount: 20000, cashOutAmount: 32000, busted: false },
    { seatId: 1, memberId: '777777', startTime: '2026-10-21 20:00:00', endTime: '2026-10-21 22:00:00', activeSeconds: 7200, restSeconds: 0, buyInAmount: 10000, cashOutAmount: 0, busted: true },
    { seatId: 2, memberId: '777777', startTime: '2026-10-22 20:00:00', endTime: '2026-10-22 21:00:00', activeSeconds: 3600, restSeconds: 0, buyInAmount: 5000 }
  ];
  assert.equal((await call('/ppm', 'PUT', { version: pp.version, tables: tt }, boss.token)).status, 200);
  let e7 = (await call('/members/EV-777777', 'GET', null, boss.token)).body;
  const s1 = e7.sessions.find((x) => x.play_date === '2026-10-20'), s2 = e7.sessions.find((x) => x.play_date === '2026-10-21'), s3 = e7.sessions.find((x) => x.play_date === '2026-10-22');
  assert.equal(s1.cash_out, 32000); assert.equal(s2.cash_out, 0); assert.equal(s2.busted, 1); assert.equal(s3.cash_out, null);
  const allBefore = e7.stats.all;
  assert.equal(allBefore.win_loss, 12000 - 10000, 'W/L = cash-out − buy-in on sessions with a cash-out');
  assert.equal(allBefore.busted, 1); assert.ok(allBefore.rest_secs >= 1800);
  assert.equal((await call(`/sessions/${s3.id}/cash-out`, 'POST', { cash_out: 7000 }, maria.token)).status, 403, 'staff cannot edit cash-out');
  assert.equal((await call(`/sessions/${s3.id}/cash-out`, 'POST', { cash_out: 7000 }, geraldine.token)).status, 200);
  e7 = (await call('/members/EV-777777', 'GET', null, boss.token)).body;
  assert.equal(e7.stats.all.win_loss, allBefore.win_loss + 2000); assert.equal(e7.stats.all.with_cash_out, allBefore.with_cash_out + 1);
  assert.equal((await call(`/sessions/${s3.id}/cash-out`, 'POST', { clear: true }, geraldine.token)).status, 200);
  assert.ok(e7.audit.some((a) => a.action === 'session.cash_out'));
}

// Group summary lists current members (even with 0 h) and players at a table now; master can correct a wrong group with past hours.
{
  const sm = (await call('/groups/summary?from=2026-01-01&to=2027-12-31', 'GET', null, boss.token)).body;
  const dee = sm.groups.find((g) => g.id === 'dee');
  assert.ok(dee.member_count >= 1); assert.ok(dee.players.some((p) => p.member_no === 'EV-000003' || p.seconds === 0) || dee.players.length >= dee.member_count);
  const owner = (await call('/members', 'POST', { nickname: 'Pat Guest', member_no: '121212', group_id: 'inhouse' }, boss.token)).body.member_no;
  const pp = (await call('/ppm', 'GET', null, boss.token)).body; const tt = structuredClone(pp.tables);
  tt[2].sessions = [{ seatId: 7, memberId: '121212', startTime: '2026-10-25 20:00:00', endTime: '2026-10-25 22:00:00', activeSeconds: 7200, restSeconds: 0, buyInAmount: 1000 }];
  await call('/ppm', 'PUT', { version: pp.version, tables: tt }, boss.token);
  let g2 = (await call('/groups/summary?from=2026-01-01&to=2027-12-31', 'GET', null, boss.token)).body;
  const inBefore = g2.groups.find((g) => g.id === 'inhouse').seconds, patBefore = g2.groups.find((g) => g.id === 'patrick').seconds;
  // A manager asks (a reason is required); nothing moves until the master approves.
  assert.equal((await call(`/members/${owner}/group`, 'POST', { group_id: 'patrick' }, geraldine.token)).status, 400, 'reason required');
  const asked = await call(`/members/${owner}/group`, 'POST', { group_id: 'patrick', note: 'plays with Patrick now' }, geraldine.token);
  assert.equal(asked.status, 200); assert.equal(asked.body.requested, true);
  g2 = (await call('/groups/summary?from=2026-01-01&to=2027-12-31', 'GET', null, boss.token)).body;
  assert.equal(g2.groups.find((g) => g.id === 'patrick').seconds, patBefore, 'request alone moves nothing');
  const reqs = (await call('/change-requests?status=pending', 'GET', null, boss.token)).body.requests.filter((r) => r.kind === 'member.group' && r.member_no === owner);
  assert.equal(reqs.length, 1); assert.match(reqs[0].summary, /In-House → Patrick/);
  assert.equal((await call(`/change-requests/${reqs[0].id}/approve`, 'POST', {}, geraldine.token)).status, 403, 'only the master approves');
  assert.equal((await call(`/change-requests/${reqs[0].id}/approve`, 'POST', {}, boss.token)).status, 200);
  g2 = (await call('/groups/summary?from=2026-01-01&to=2027-12-31', 'GET', null, boss.token)).body;
  assert.equal(g2.groups.find((g) => g.id === 'patrick').seconds, patBefore + 7200, 'approved: all past hours move to the new group');
  assert.equal(g2.groups.find((g) => g.id === 'inhouse').seconds, inBefore - 7200);
  // The master changes directly, also taking all past hours along.
  await call(`/members/${owner}/group`, 'POST', { group_id: 'inhouse' }, boss.token);
  g2 = (await call('/groups/summary?from=2026-01-01&to=2027-12-31', 'GET', null, boss.token)).body;
  assert.equal(g2.groups.find((g) => g.id === 'inhouse').seconds, inBefore, 'master change moves past hours back');
}

// Same nickname: the nationality is shown after it.
{
  await call('/members', 'POST', { nickname: 'Twin', nationality: 'Taiwanese', member_no: '900001' }, boss.token);
  let hits = (await call('/members?q=twin', 'GET', null, boss.token)).body.members;
  assert.equal(hits[0].nick_label, 'Twin', 'unique nickname shown as is');
  const dup = await call('/members', 'POST', { nickname: 'twin', nationality: 'Korean', member_no: '900002' }, boss.token);
  assert.equal(dup.status, 409); assert.equal(dup.body.code, 'possible_duplicate'); assert.equal(dup.body.matches[0].member_no, 'EV-900001'); assert.deepEqual(dup.body.matches[0].why, ['nickname']);
  await call('/members', 'POST', { nickname: 'twin', nationality: 'Korean', member_no: '900002', confirm_duplicate: true }, boss.token);
  await call('/members', 'POST', { nickname: 'TWIN', member_no: '900003', confirm_duplicate: true }, boss.token);
  hits = (await call('/members?q=twin', 'GET', null, boss.token)).body.members;
  assert.deepEqual(hits.map((h) => h.nick_label).sort(), ['TWIN (EV-900003)', 'Twin (Taiwan)', 'twin (South Korea)']);
  assert.equal((await call('/members/900002', 'GET', null, boss.token)).body.member.nick_label, 'twin (South Korea)');
}

// New members get the smallest free number (gaps are filled, retired numbers skipped).
{
  const nx = (await call('/members/next-number', 'GET', null, maria.token)).body.member_no;
  const used = new Set(sql.prepare("SELECT member_no FROM members").all().map((r) => r.member_no));
  assert.ok(!used.has(nx), 'next number is free');
  const created = (await call('/members', 'POST', { nickname: 'Gap filler' }, maria.token)).body.member_no;
  assert.equal(created, nx, 'blank number takes the suggested one');
  const n = Number(nx.slice(3));
  for (let k = 1; k < n; k++) { const c = 'EV-' + String(k).padStart(6, '0'); assert.ok(used.has(c) || sql.prepare('SELECT 1 FROM member_number_history WHERE old_no=?').get(c), c + ' should be taken'); }
}

// Nationality: one spelling per country.
assert.equal((await call('/members/EV-444444', 'PUT', { nationality: 'Taiwanese' }, boss.token)).status, 200);
assert.equal((await call('/members/EV-444444', 'GET', null, boss.token)).body.member.nationality, 'Taiwan');
await call('/members/EV-444444', 'PUT', { nationality: '  korean ' }, boss.token);
assert.equal((await call('/members/EV-444444', 'GET', null, boss.token)).body.member.nationality, 'South Korea');
await call('/members/EV-444444', 'PUT', { nationality: 'Brazil' }, boss.token);
assert.equal((await call('/members/EV-444444', 'GET', null, boss.token)).body.member.nationality, 'Brazil', 'other countries kept as typed');
sql.exec("UPDATE members SET nationality='台灣' WHERE member_no='EV-444444'");
sql.exec(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'));
assert.equal((await call('/members/EV-444444', 'GET', null, boss.token)).body.member.nationality, 'Taiwan', 'old rows cleaned on deploy');

{ // Remark on a new member is saved to the staff notes.
  const no = (await call('/members', 'POST', { nickname: 'Hyun', staff_notes: 'Prefers Table 3' }, boss.token)).body.member_no;
  assert.equal((await call('/members/' + no, 'GET', null, boss.token)).body.member.staff_notes, 'Prefers Table 3');
}
{ // Possible duplicates by phone; master merge and delete.
  await call('/members', 'POST', { nickname: 'Patrick P', phone: '+63 917 555 1234', member_no: '333333', group_id: 'patrick', staff_notes: 'VIP' }, boss.token);
  const d = await call('/members', 'POST', { nickname: 'Pat', phone: '09175551234' }, boss.token);
  assert.equal(d.body.code, 'possible_duplicate'); assert.deepEqual(d.body.matches[0].why, ['phone']);
  await call('/members', 'POST', { nickname: 'Pat', email: 'pat@x.com', member_no: '100000', group_id: 'patrick', confirm_duplicate: true, staff_notes: 'Came Friday' }, boss.token);
  const pt = structuredClone((await call('/ppm', 'GET', null, boss.token)).body);
  pt.tables[3].sessions = [{ seatId: 1, memberId: '100000', startTime: '2026-10-29 20:00:00', endTime: '2026-10-29 21:00:00', activeSeconds: 3600, restSeconds: 0, buyInAmount: 1000 }];
  assert.equal((await call('/ppm', 'PUT', { version: pt.version, tables: pt.tables }, boss.token)).status, 200);
  await call('/members/100000/rewards', 'POST', { type: 'promo_chip', amount: 500, staff: 'Boss' }, boss.token);
  assert.equal((await call('/members/100000/merge', 'POST', { into: '333333' }, maria.token)).status, 403, 'master only');
  const mg = await call('/members/100000/merge', 'POST', { into: '333333', staff: 'Boss' }, boss.token);
  assert.equal(mg.status, 200, JSON.stringify(mg.body));
  const kept = (await call('/members/333333', 'GET', null, boss.token)).body;
  assert.equal(kept.stats.all.secs, 3600, 'game time moved'); assert.equal(kept.member.email, 'pat@x.com', 'blank fields filled');
  assert.match(kept.member.staff_notes, /VIP[\s\S]*Came Friday/);
  assert.equal((await call('/members/100000', 'GET', null, boss.token)).body.moved_to, 'EV-333333', 'old number points to the kept member');
  // Delete: needs confirmation when there are records; records go back to Unmatched.
  assert.equal((await call('/members/333333/delete', 'POST', {}, maria.token)).status, 403);
  const del = await call('/members/333333/delete', 'POST', { staff: 'Boss' }, boss.token);
  assert.equal(del.body.code, 'has_records'); assert.equal(del.body.sessions, 1);
  assert.equal((await call('/members/333333/delete', 'POST', { staff: 'Boss', confirm: true }, boss.token)).status, 200);
  assert.equal((await call('/members/333333', 'GET', null, boss.token)).status, 404);
  assert.equal((await call('/members/100000', 'GET', null, boss.token)).status, 404, 'alias removed too');
  const empty = (await call('/members', 'POST', { nickname: 'Oops' }, boss.token)).body.member_no;
  assert.equal((await call('/members/' + empty + '/delete', 'POST', { staff: 'Boss' }, boss.token)).status, 200, 'no records: deleted at once');
}
{ // Merge and delete with a member card, a cage buy-in, promotion points, tickets and tournaments (was a Service error).
  const mk = async (nickname, member_no) => { assert.equal((await call('/members', 'POST', { nickname, member_no, confirm_duplicate: true }, boss.token)).status, 200); return sql.prepare('SELECT id FROM members WHERE member_no=?').get('EV-' + member_no).id; };
  const card = (uid, id) => sql.prepare('INSERT INTO member_cards(uid,member_id,active,linked_at) VALUES(?,?,1,1)').run(uid, id);
  const wait = (id, no, status) => Number(sql.prepare('INSERT INTO ppm_waiting(member_id,member_no,amount,status,created_at) VALUES(?,?,20000,?,1)').run(id, no, status).lastInsertRowid);
  const keep = await mk('Jin Keep', '555001'), dup = await mk('Jin Dup', '555002');
  card('CARD-DUP', dup);
  const w = wait(dup, 'EV-555002', 'waiting');
  sql.prepare("INSERT INTO ppm_holds(waiting_id,member_id,member_no,cage_player,amount,hold_entry,created_at) VALUES(?,?,'EV-555002','Jin',20000,'h1',1)").run(w, dup);
  sql.prepare("INSERT INTO promo_ledger(campaign_id,member_id,kind,points_c,created_at) VALUES(999,?,'adjust',500,1)").run(dup);
  sql.prepare("INSERT INTO tourney_entries(tourney_id,member_id,member_no,name,created_at) VALUES(999,?,'EV-555002','Jin',1)").run(dup);
  sql.prepare("INSERT INTO tourney_tx(tourney_id,member_id,kind,at) VALUES(999,?,'buyin',1)").run(dup);
  assert.equal((await call('/members/555002/delete', 'POST', { confirm: true }, boss.token)).status, 409, 'chips on hold: not deleted');
  const mg = await call('/members/555002/merge', 'POST', { into: '555001' }, boss.token);
  assert.equal(mg.status, 200, JSON.stringify(mg.body));
  for (const t of ['member_cards', 'ppm_waiting', 'ppm_holds', 'promo_ledger', 'tourney_entries', 'tourney_tx']) {
    assert.equal(sql.prepare(`SELECT COUNT(*) n FROM ${t} WHERE member_id=?`).get(dup).n, 0, t + ' left behind');
    assert.equal(sql.prepare(`SELECT COUNT(*) n FROM ${t} WHERE member_id=?`).get(keep).n, 1, t + ' moved');
  }
  assert.equal(sql.prepare('SELECT member_no FROM ppm_waiting WHERE id=?').get(w).member_no, 'EV-555001');
  assert.equal(sql.prepare("SELECT active FROM member_cards WHERE uid='CARD-DUP'").get().active, 1, 'only card stays active');
  const dup2 = await mk('Jin Dup2', '555003'); card('CARD-DUP2', dup2);
  assert.equal((await call('/members/555003/merge', 'POST', { into: '555001' }, boss.token)).status, 200);
  assert.deepEqual(sql.prepare('SELECT uid FROM member_cards WHERE member_id=? AND active=1').all(keep).map((r) => r.uid), ['CARD-DUP'], 'one active card after a merge');
  const pts = await call('/members/555001/delete', 'POST', { confirm: true }, boss.token);
  assert.equal(pts.status, 409);
  const plain = await mk('Card Only', '555004'); card('CARD-4', plain); wait(plain, 'EV-555004', 'seated');
  assert.equal((await call('/members/555004/delete', 'POST', { confirm: true }, boss.token)).status, 200, 'card and old buy-ins do not block a delete');
  sql.exec("DELETE FROM tourney_entries WHERE tourney_id=999; DELETE FROM tourney_tx WHERE tourney_id=999; DELETE FROM promo_ledger WHERE campaign_id=999; DELETE FROM ppm_holds WHERE hold_entry='h1'; DELETE FROM ppm_waiting WHERE member_no='EV-555001'");
}
{ // Merge / new number: the cage's records follow the kept member (was: "never seated in PPM" for the old number).
  const mk = async (nickname, member_no) => assert.equal((await call('/members', 'POST', { nickname, member_no, confirm_duplicate: true }, boss.token)).status, 200);
  const doc = (coll, id, d) => sql.prepare("INSERT INTO cage_docs(coll,id,data,deleted,version,rev,updated) VALUES(?,?,?,0,1,1,0)").run(coll, id, JSON.stringify(d));
  const get = (coll, id) => { const r = sql.prepare('SELECT * FROM cage_docs WHERE coll=? AND id=?').get(coll, id); return { ...r, d: JSON.parse(r.data) }; };
  await mk('Cg Keep', '556001'); await mk('Cg Dup', '556002');
  doc('players', 'pk', { name: 'Cg', no: 'EV-556001', openDep: 100, openLoan: 0 }); doc('players', 'pd', { name: 'CG', no: '556002', openDep: 50, openLoan: 0 });
  doc('players', 'ps', { name: 'Sub', under: 'pd' }); doc('players', 'other', { name: 'Other', no: 'EV-556009' });
  doc('entries', 'x1', { type: 'buyin', date: '2026-12-20', player: 'pd', amount: 20000, legs: [{ a: 'day', m: 'cash', v: 20000 }, { a: 'dep', p: 'pd', v: 5 }], snap: { pd: 1 }, note: 'pd' });
  doc('entries', 'x2', { type: 'buyin', date: '2026-12-20', player: 'other', amount: 7000, legs: [] });
  doc('entries', 'x3', { type: 'comp_chips', player: null, memberNo: 'EV-556002', amount: 500, legs: [] });
  doc('corrections', 'k1', { status: 'pending', newEntry: { player: 'pd' } });
  const rev0 = sql.prepare('SELECT rev FROM cage_meta WHERE id=1').get().rev;
  assert.equal((await call('/members/556002/merge', 'POST', { into: '556001' }, boss.token)).status, 200);
  const x1 = get('entries', 'x1');
  assert.deepEqual([x1.d.player, x1.d.legs[1].p, x1.d.amount, x1.d.legs[0].v, x1.d.snap.pd, x1.version], ['pk', 'pk', 20000, 20000, 1, 2]);
  assert.equal(x1.rev, rev0 + 1, 'open cage pages pick it up');
  assert.equal(get('entries', 'x2').version, 1, 'other players untouched'); assert.equal(get('entries', 'x2').d.player, 'other');
  assert.equal(get('entries', 'x3').d.memberNo, 'EV-556001'); assert.equal(get('corrections', 'k1').d.newEntry.player, 'pk'); assert.equal(get('players', 'ps').d.under, 'pk');
  assert.equal(get('players', 'pd').deleted, 1); assert.equal(get('players', 'pk').d.openDep, 150);
  // Only the old number is known at the cage: that record takes the new number.
  assert.equal((await call('/members/556001/number', 'POST', { member_no: '556003' }, boss.token)).status, 200);
  assert.equal(get('players', 'pk').d.no, 'EV-556003');
  sql.exec('DELETE FROM cage_docs');
}
{ // Master deletes a game session; the next PPM save does not bring it back.
  await call('/members', 'POST', { nickname: 'Oops Table', member_no: '777777' }, boss.token);
  let cur = (await call('/ppm', 'GET', null, boss.token)).body;
  cur.tables[2].sessions = [...cur.tables[2].sessions, { seatId: 1, memberId: '777777', startTime: '2026-10-28 01:14:00', endTime: '2026-10-28 01:14:30', activeSeconds: 30, restSeconds: 0, buyInAmount: 12000 }];
  assert.equal((await call('/ppm', 'PUT', { version: cur.version, tables: cur.tables }, boss.token)).status, 200);
  const vs = (await call('/members/777777', 'GET', null, boss.token)).body.sessions;   const victim = vs.find((x) => x.buy_in === 12000);
  assert.equal(victim.buy_in, 12000);
  assert.equal((await call('/sessions/' + victim.id + '/delete', 'POST', {}, maria.token)).status, 403);
  assert.equal((await call('/sessions/' + victim.id + '/delete', 'POST', {}, boss.token)).status, 200);
  cur = (await call('/ppm', 'GET', null, boss.token)).body;
  assert.equal((await call('/ppm', 'PUT', { version: cur.version, tables: cur.tables }, boss.token)).status, 200);
  const left = (await call('/members/777777', 'GET', null, boss.token)).body.sessions;
  assert.equal(left.length, vs.length - 1, 'deleted session stays deleted'); assert.ok(!left.some((x) => x.buy_in === 12000));
}
{ // Master edits a session's times, buy-in and cash-out.
  const x = (await call('/members/777777', 'GET', null, boss.token)).body.sessions[0];
  const body = { start_at: x.start_at, end_at: x.start_at + 7200, active_seconds: 6000, rest_seconds: 600, buy_in: 45000, cash_out: 14800 };
  assert.equal((await call('/sessions/' + x.id + '/edit', 'POST', body, maria.token)).status, 403);
  assert.equal((await call('/sessions/' + x.id + '/edit', 'POST', { ...body, active_seconds: 9000 }, boss.token)).status, 400, 'play time cannot exceed the session');
  assert.equal((await call('/sessions/' + x.id + '/edit', 'POST', body, boss.token)).status, 200);
  const y = (await call('/members/777777', 'GET', null, boss.token)).body.sessions.find((s) => s.id === x.id);
  assert.deepEqual([y.buy_in, y.cash_out, y.active_seconds, y.rest_seconds, y.end_at - y.start_at], [45000, 14800, 6000, 600, 7200]);
  assert.equal((await call('/sessions/' + x.id + '/edit', 'POST', { ...body, cash_out: '', busted: false }, boss.token)).status, 200);
  assert.equal((await call('/members/777777', 'GET', null, boss.token)).body.sessions.find((s) => s.id === x.id).cash_out, null, 'blank clears the cash-out');
}
{ // Members sorted by last play; master moves one session to another member.
  const list = (await call('/members?sort=last&limit=200', 'GET', null, boss.token)).body.members;
  const lp = list.map((m) => m.last_play).filter((x) => x != null);
  assert.ok(lp.length > 1 && lp.every((x, i) => i === 0 || lp[i - 1] >= x), 'most recent first');
  assert.equal(list[list.length - 1].last_play, null, 'never played at the end');
  const x = (await call('/members/777777', 'GET', null, boss.token)).body.sessions[0];
  assert.equal((await call('/sessions/' + x.id + '/move', 'POST', { member_no: '444444' }, maria.token)).status, 403);
  const mv = await call('/sessions/' + x.id + '/move', 'POST', { member_no: '444444', confirm: true }, boss.token);
  assert.equal(mv.status, 200, JSON.stringify(mv.body));
  assert.ok((await call('/members/444444', 'GET', null, boss.token)).body.sessions.some((s) => s.id === x.id));
}
{ // Master recovers a session that never reached the member system, from the CSV PPM exported.
  await call('/members', 'POST', { nickname: 'JOY', member_no: '666666', confirm_duplicate: true }, boss.token);
  const rows = [{ table: 'T1', seat: '7', member: 'JOY (666666)', start: '2026-11-03 03:06:19', end: '2026-11-03 05:57:15', active: '10224', rest: '31', buy_in: '10000', cash_out: '' }];
  assert.equal((await call('/sessions/import-ppm', 'POST', { rows, dry_run: true }, maria.token)).status, 403);
  const dry = (await call('/sessions/import-ppm', 'POST', { rows, dry_run: true, blinds: '50 / 100' }, boss.token)).body.rows[0];
  assert.equal(dry.status, 'missing'); assert.equal(dry.will_go_to, 'EV-666666');
  const imp = (await call('/sessions/import-ppm', 'POST', { rows, blinds: '50 / 100' }, boss.token)).body;
  assert.equal(imp.imported, 1); assert.equal(imp.rows[0].status, 'recorded'); assert.equal(imp.rows[0].member_no, 'EV-666666');
  const joy = (await call('/members/666666', 'GET', null, boss.token)).body.sessions[0];
  assert.deepEqual([joy.table_name, joy.seat, joy.active_seconds, joy.buy_in, joy.blinds], ['T1', 7, 10224, 10000, '50 / 100']);
  assert.equal((await call('/sessions/import-ppm', 'POST', { rows }, boss.token)).body.imported, 0, 'importing twice adds nothing');
}
{ // A PPM save reports where each finished session went; the 5-minute check records anything a save missed.
  let cur = (await call('/ppm', 'GET', null, boss.token)).body;
  cur.tables[1].sessions = [...cur.tables[1].sessions, { seatId: 4, memberId: 'JOY (666666)', startTime: '2026-11-03 06:00:00', endTime: '2026-11-03 07:00:00', activeSeconds: 3500, restSeconds: 0, buyInAmount: 8000, cashOutAmount: 9000 }];
  const saved = await call('/ppm', 'PUT', { version: cur.version, tables: cur.tables }, boss.token);
  assert.equal(saved.status, 200); assert.equal(saved.body.sync.inserted, 1);
  assert.deepEqual(saved.body.sync.sessions[0], { ref: 'JOY (666666)', table: cur.tables[1].name, seat: 4, member_no: 'EV-666666' });
  // Simulate a session that reached PPM but was never copied (e.g. the copy failed), then the scheduled check.
  const row = JSON.parse(sql.prepare('SELECT data FROM ppm WHERE id=1').get().data);
  row[1].sessions.push({ seatId: 5, memberId: 'JOY (666666)', startTime: '2026-11-03 07:10:00', endTime: '2026-11-03 07:20:00', activeSeconds: 600, restSeconds: 0, buyInAmount: 1000 });
  sql.prepare('UPDATE ppm SET data=? WHERE id=1').run(JSON.stringify(row));
  let waits = []; await worker.scheduled({}, env, { waitUntil: (p) => waits.push(p) }); await Promise.all(waits);
  assert.ok((await call('/members/666666', 'GET', null, boss.token)).body.sessions.some((x) => x.start_at && x.seat === 5), 'scheduled check recorded it');
}
{ // Regression: a busy night (more than 50 finished sessions in PPM) must still record new sessions.
  let cur = (await call('/ppm', 'GET', null, boss.token)).body;
  const many = Array.from({ length: 60 }, (_, k) => ({ seatId: (k % 9) + 1, memberId: 'Night' + k, startTime: '2026-11-03 01:' + String(k % 60).padStart(2, '0') + ':00', endTime: '2026-11-03 02:' + String(k % 60).padStart(2, '0') + ':00', activeSeconds: 3600, restSeconds: 0, buyInAmount: 1000 }));
  cur.tables[3].sessions = many;
  let r = await call('/ppm', 'PUT', { version: cur.version, tables: cur.tables }, boss.token);
  assert.equal(r.body.sync.error, undefined, String(r.body.sync.error)); assert.equal(r.body.sync.inserted, 60);
  cur.tables = r.body.tables; cur.tables[3].sessions.push({ seatId: 6, memberId: 'Hee (888888)', startTime: '2026-11-03 03:07:42', endTime: '2026-11-03 05:59:36', activeSeconds: 9135, restSeconds: 1176, buyInAmount: 14175, cashOutAmount: 14500 });
  r = await call('/ppm', 'PUT', { version: r.body.version, tables: cur.tables }, boss.token);
  assert.equal(r.body.sync.error, undefined, String(r.body.sync.error)); assert.equal(r.body.sync.inserted, 1, 'the 61st session is recorded too');
}
{ // A retired group is hidden and cannot be chosen.
  sql.exec("UPDATE member_groups SET active=0 WHERE id='dee'"); sql.exec("UPDATE members SET group_id='hee' WHERE group_id='dee'");
  assert.ok(!(await call('/groups', 'GET', null, boss.token)).body.groups.some((g) => g.id === 'dee'));
  assert.equal((await call('/members', 'POST', { nickname: 'Retired Test', group_id: 'dee', confirm_duplicate: true }, boss.token)).status, 400);
  sql.exec("UPDATE member_groups SET active=1 WHERE id='dee'");
}
{ // PPM name check and close-table check.
  await call('/members', 'POST', { nickname: 'NASH', member_no: '000522', confirm_duplicate: true }, boss.token);
  let rv = (await call('/members/resolve?ref=NSH', 'GET', null, maria.token)).body;
  assert.equal(rv.member, null); assert.equal(rv.suggestions[0].member_no, 'EV-000522', 'NSH suggests NASH');
  rv = (await call('/members/resolve?ref=' + encodeURIComponent('NASH (000522)'), 'GET', null, maria.token)).body;
  assert.equal(rv.member.member_no, 'EV-000522');
  assert.equal((await call('/members/resolve?ref=Zzzqq', 'GET', null, maria.token)).body.suggestions.length, 0);
  let cur = (await call('/ppm', 'GET', null, boss.token)).body;
  const tn = cur.tables[2].name;
  cur.tables[2].isRunning = true;
  cur.tables[2].sessions = [{ seatId: 2, memberId: 'NSH', startTime: '2026-11-05 20:00:00', endTime: '2026-11-05 21:00:00', activeSeconds: 3600, restSeconds: 0, buyInAmount: 5000 },
    { seatId: 3, memberId: 'NASH (000522)', startTime: '2026-11-05 20:00:00', endTime: '2026-11-05 21:00:00', activeSeconds: 3600, restSeconds: 0, buyInAmount: 5000, cashOutAmount: 6000 }];
  cur.tables[2].seats[4] = { ...cur.tables[2].seats[4], status: 'seated', memberId: 'Walkin', sessionStart: '2026-11-05 21:10:00', activeSeconds: 0, restSeconds: 0, lastActiveStart: Date.now(), buyInAmount: 1000 };
  assert.equal((await call('/ppm', 'PUT', { version: cur.version, tables: cur.tables }, boss.token)).status, 200);
  const cc = (await call('/sessions/close-check?table=' + tn, 'GET', null, maria.token)).body;
  assert.deepEqual(cc.unmatched.map((x) => [x.seat, x.ref, x.left]), [[2, 'NSH', true], [5, 'Walkin', false]]);
  assert.deepEqual(cc.missing_cash_out.map((x) => [x.seat, x.ref]), [[2, 'NSH']]);
  cur = (await call('/ppm', 'GET', null, boss.token)).body; cur.tables[2].seats[4] = { id: 5, status: 'idle', memberId: '' }; cur.tables[2].isRunning = false;
  await call('/ppm', 'PUT', { version: cur.version, tables: cur.tables }, boss.token);
}
{ // Manager edits need the master's approval; staff cannot edit; everything is logged.
  const gm = (await call('/login', 'POST', { username: 'Geraldine', password: 'secret-g' })).body.token;
  const sess = (await call('/members/666666', 'GET', null, boss.token)).body.sessions[0];
  assert.equal((await call('/sessions/' + sess.id + '/edit', 'POST', { buy_in: 1 }, maria.token)).status, 403, 'staff cannot edit');
  assert.equal((await call('/sessions/' + sess.id + '/edit', 'POST', { buy_in: 1 }, gm)).status, 400, 'a reason is required');
  const body = { start_at: sess.start_at, end_at: sess.end_at, active_seconds: sess.active_seconds, rest_seconds: sess.rest_seconds, buy_in: 12345, cash_out: 20000, busted: false };
  let r = await call('/sessions/' + sess.id + '/edit', 'POST', { ...body, reason: 'Wrong buy-in typed at the table' }, gm);
  assert.equal(r.status, 200); assert.equal(r.body.pending, true); assert.match(r.body.summary, /buy-in .* → 12345/);
  assert.equal((await call('/members/666666', 'GET', null, boss.token)).body.sessions[0].buy_in, sess.buy_in, 'nothing changes before approval');
  assert.equal((await call('/members/666666', 'GET', null, boss.token)).body.sessions[0].pending_change.id, r.body.request_id);
  assert.equal((await call('/sessions/' + sess.id + '/delete', 'POST', { reason: 'x' }, gm)).status, 409, 'one open request per session');
  assert.equal((await call('/change-requests/' + r.body.request_id + '/approve', 'POST', {}, gm)).status, 403, 'only the master approves');
  assert.equal((await call('/change-requests/' + r.body.request_id + '/approve', 'POST', {}, boss.token)).status, 200);
  const after = (await call('/members/666666', 'GET', null, boss.token)).body;
  assert.equal(after.sessions[0].buy_in, 12345); assert.equal(after.sessions[0].cash_out, 20000); assert.equal(after.sessions[0].pending_change, null);
  // A rejected move changes nothing.
  r = await call('/sessions/' + sess.id + '/move', 'POST', { member_no: '000522', reason: 'Wrong player' }, gm);
  assert.equal((await call('/change-requests/' + r.body.request_id + '/reject', 'POST', { note: 'It was right' }, boss.token)).status, 200);
  assert.ok((await call('/members/666666', 'GET', null, boss.token)).body.sessions.some((x) => x.id === sess.id));
  const log = (await call('/audit?category=&limit=50', 'GET', null, boss.token)).body.entries.map((e) => e.action);
  for (const a of ['change.request', 'change.approve', 'change.reject', 'session.edit']) assert.ok(log.includes(a), 'logged ' + a);
  assert.equal((await call('/change-requests?status=approved', 'GET', null, gm)).body.requests[0].reason, 'Wrong buy-in typed at the table');
  // The master still edits directly.
  assert.equal((await call('/sessions/' + sess.id + '/edit', 'POST', { ...body, buy_in: 10000 }, boss.token)).body.pending, undefined);
}
{ // New host groups; A.A carries the junket-operator label.
  const gs = (await call('/groups', 'GET', null, boss.token)).body.groups;
  assert.equal(gs.find((g) => g.id === 'jin').name, 'JIN pogi');
  assert.equal(gs.find((g) => g.id === 'aa').label, 'Junket Operator · 100-200'); assert.equal(gs.find((g) => g.id === 'aa').kind, 'host');
  assert.equal((await call('/groups/summary', 'GET', null, boss.token)).body.groups.find((g) => g.id === 'aa').label, 'Junket Operator · 100-200');
}
// Quick add from PPM while seating: nickname, nationality and group required; marked incomplete until the name is filled in.
{
  const st = (await call('/login', 'POST', { username: 'maria', password: 'secret-m' })).body.token;
  assert.equal((await call('/members', 'POST', { quick: true, nickname: 'Zed', group_id: 'hee' }, st)).status, 400, 'nationality required');
  assert.equal((await call('/members', 'POST', { quick: true, nickname: 'Zed', nationality: 'Japan' }, st)).status, 400, 'group required');
  assert.equal((await call('/members', 'POST', { quick: true, nationality: 'Japan', group_id: 'hee' }, st)).status, 400, 'nickname required');
  const q = await call('/members', 'POST', { quick: true, nickname: 'Zed', nationality: 'Japan', group_id: 'hee', member_no: '999999', where: 'T2 #4' }, st);
  assert.equal(q.status, 200); assert.notEqual(q.body.member_no, 'EV-999999', 'quick add always takes the next free number');
  const m = (await call('/members/' + q.body.member_no, 'GET', null, token)).body.member;
  assert.equal(m.incomplete, true); assert.equal(m.source, 'ppm'); assert.equal(m.group_id, 'hee');
  assert.ok((await call('/members?incomplete=1', 'GET', null, token)).body.members.some((x) => x.member_no === q.body.member_no));
  const dup = await call('/members', 'POST', { quick: true, nickname: 'Zed', nationality: 'Japan', group_id: 'hee' }, st);
  assert.equal(dup.status, 409, 'duplicate nickname caught'); assert.equal(dup.body.matches[0].member_no, q.body.member_no);
  assert.equal((await call('/members/' + q.body.member_no, 'PUT', { surname: 'Tanaka' }, token)).status, 200);
  assert.equal((await call('/members/' + q.body.member_no, 'GET', null, token)).body.member.incomplete, false, 'complete once the name is in');
}
{ // sort=new: active first, newest added on top
  const all = (await call('/members?limit=200&sort=new', 'GET', null, token)).body.members;
  const firstInactive = all.findIndex((m) => m.status !== 'active');
  assert.ok(firstInactive === -1 || all.slice(firstInactive).every((m) => m.status !== 'active'), 'active members first');
  const act = all.filter((m) => m.status === 'active');
  assert.ok(act.every((m, i) => i === 0 || act[i - 1].created_at >= m.created_at), 'newest first');
  const p2 = (await call('/members?limit=2&offset=2&sort=new', 'GET', null, token)).body;
  assert.deepEqual(p2.members.map((m) => m.member_no), all.slice(2, 4).map((m) => m.member_no), 'pages line up');
}
{ // Rewards page: issue a comp; the cage records it when it pays
  assert.equal((await call('/rewards/issue', 'POST', { member_no: 'EV-000001', type: 'transportation', amount: 1200, detail: 'airport' }, token)).status, 400, 'old type no longer given');
  assert.equal((await call('/rewards/issue', 'POST', { member_no: 'EV-000001', type: 'free_chip', amount: 1200, detail: 'x' }, token)).status, 400, 'free chip no longer given');
  assert.equal((await call('/rewards/issue', 'POST', { member_no: 'EV-000001', type: 'rakeback', amount: 3000, detail: 'Week 46' }, token)).status, 200, 'rakeback');
  assert.equal((await call('/rewards/issue', 'POST', { member_no: 'EV-000001', type: 'fnb', amount: 800, detail: 'Dinner' }, token)).status, 200, 'food and beverage');
  assert.equal((await call('/rewards/issue', 'POST', { member_no: 'EV-000001', type: 'transport_grab', amount: 1200, detail: '' }, token)).status, 400, 'detail');
  { const o = await call('/rewards/issue', 'POST', { member_no: 'EV-000001', type: 'other', amount: 500, detail: '' }, token); assert.equal(o.status, 400); assert.match(o.body.error, /detail/, 'Other is a known type; it needs the detail'); }
  assert.equal((await call('/rewards/issue', 'POST', { member_no: 'NOPE', type: 'hotel', amount: 1, detail: 'x' }, token)).status, 400, 'member');
  const r1 = (await call('/rewards/issue', 'POST', { member_no: 'EV-000001', type: 'transport_grab', amount: 1200, detail: 'Hotel to club', pay: 'cash', date: '2026-11-17' }, token)).body;
  assert.ok(r1.ok && r1.cage === 'cash');
  const r2 = (await call('/rewards/issue', 'POST', { member_no: 'EV-000001', type: 'promo_chip', amount: 2000, detail: 'Birthday', pay: 'chips', date: '2026-11-17' }, token)).body;
  const c1 = sql.prepare("SELECT data FROM cage_docs WHERE coll='entries' AND id=?").get('rw-' + r1.id);
  const d1 = JSON.parse(c1.data);
  assert.equal(d1.type, 'op_out'); assert.deepEqual(d1.legs, [{ a: 'cf', m: 'cash', v: -1200 }]); assert.equal(d1.cat, 'Player comps · Transportation-Grab'); assert.equal(d1.date, '2026-11-17');
  assert.deepEqual(JSON.parse(sql.prepare("SELECT data FROM cage_docs WHERE coll='entries' AND id=?").get('rw-' + r2.id).data).legs, [{ a: 'chip', m: 'chips', v: -2000 }]);
  const list = (await call('/rewards/list?from=2026-11-17&to=2026-11-17', 'GET', null, token)).body.rewards;
  const t = list.find((x) => x.id === r1.id);
  assert.equal(t.detail, 'Hotel to club'); assert.equal(t.cage.how, 'cash');
  assert.equal((await call(`/rewards/${r1.id}/void`, 'POST', { staff: 'K. Lim', reason: 'Wrong player' }, token)).status, 200);
  assert.equal(JSON.parse(sql.prepare("SELECT data FROM cage_docs WHERE coll='entries' AND id=?").get('rw-' + r1.id).data).voided, true);
}
{ // member stats for a range of business days
  const r = (await call('/members/EV-000001?from=2026-10-01&to=2026-11-17', 'GET', null, token)).body.stats.day;
  assert.equal(r.from, '2026-10-01'); assert.equal(r.to, '2026-11-17'); assert.ok(r.end > r.start);
  const one = (await call('/members/EV-000001?day=2026-10-05', 'GET', null, token)).body.stats.day;
  assert.equal(one.from, '2026-10-05'); assert.equal(one.to, '2026-10-05');
  assert.ok(r.rewards >= one.rewards);
}
{ // Operator / Agent overview: every group's share of the room; Patrick is a Junket Operator again.
  const o = (await call('/groups/overview?month=2026-10', 'GET', null, token)).body;
  assert.ok(o.months && o.totals && Array.isArray(o.groups));
  const pat = o.groups.find((g) => g.id === 'patrick');
  assert.equal(pat.label, 'Junket Operator'); assert.equal(pat.role, 'operator');
  assert.equal(o.groups.find((g) => g.id === 'hee').role, 'operator');
  assert.equal(o.groups.find((g) => g.id === 'marco').role, 'agent');
  for (const k of ['this', 'last']) {
    assert.equal(o.totals[k].seconds, o.groups.reduce((a, g) => a + g[k].seconds, 0), 'hours add up to the room: ' + k);
    assert.equal(o.totals[k].players, o.groups.reduce((a, g) => a + g[k].players, 0), 'each player counted once: ' + k);
  }
  { // a player who changed group in December counts once, all his December hours with his latest group
    const no = (await call('/members', 'POST', { nickname: 'OvMover', nationality: 'Korea', group_id: 'jin', confirm_duplicate: true }, token)).body.member_no;
    const mid = sql.prepare('SELECT id FROM members WHERE member_no=?').get(no).id;
    const t0 = Date.parse('2026-12-03T20:00:00+08:00') / 1000, t1 = Date.parse('2026-12-09T20:00:00+08:00') / 1000;
    sql.prepare("INSERT INTO play_sessions(session_key,member_id,member_ref,group_id,play_date,start_at,end_at,active_seconds,created_at) VALUES('ov1',?,'x','dee','2026-12-03',?,?,3600,0),('ov2',?,'x','jin','2026-12-09',?,?,1800,0)").run(mid, t0, t0 + 3600, mid, t1, t1 + 1800);
    const d = (await call('/groups/overview?month=2026-12', 'GET', null, token)).body;
    const gd = (id) => (d.groups.find((g) => g.id === id) || { this: { players: 0, seconds: 0 } }).this;
    assert.equal(gd('dee').players, 0); assert.equal(gd('jin').players, 1); assert.equal(gd('jin').seconds >= 5400, true, 'both sessions under the latest group');
    assert.equal(d.totals.this.players, d.groups.reduce((a, g) => a + g.this.players, 0));
  }
  const roles = o.groups.map((g) => g.role); assert.deepEqual(roles, [...roles].sort((a, b) => ['operator', 'agent', 'house', 'none', 'guest'].indexOf(a) - ['operator', 'agent', 'house', 'none', 'guest'].indexOf(b)), 'operators first');
}
// A new nickname / nationality follows to the cage's own player record; accounts and a name the cage chose itself stay. The one-time nationality copy.
{
  const no = (await call('/members', 'POST', { nickname: 'ZED KOREAN', nationality: 'South Korea', confirm_duplicate: true }, token)).body.member_no;
  const doc = (id, d) => sql.prepare("INSERT INTO cage_docs(coll,id,data,deleted,version,rev,updated) VALUES('players',?,?,0,1,1,0)").run(id, JSON.stringify(d));
  const get = (id) => { const r = sql.prepare("SELECT * FROM cage_docs WHERE coll='players' AND id=?").get(id); return { ...r, d: JSON.parse(r.data) }; };
  doc('zed', { name: 'Zed Korean', no, account: true, openDep: 500 }); doc('own', { name: 'MR ZED', no: no.replace('EV-', '#') }); doc('oth', { name: 'ZED KOREAN', no: '' });
  sql.exec("DELETE FROM audit_log WHERE action='cage.nationality-2026-12-30'");
  const schema = readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'), block = schema.slice(schema.indexOf("-- 30 Dec 2026 (owner): the cage shows each player's nationality"));
  sql.exec(block); assert.equal(get('zed').d.nat, 'South Korea'); assert.equal(get('own').d.nat, 'South Korea'); assert.equal(get('oth').d.nat, undefined);
  const v = get('zed').version; sql.exec(block); assert.equal(get('zed').version, v, 'runs once');
  assert.equal((await call('/members/' + no, 'PUT', { nickname: 'ZED', nationality: 'Taiwan' }, token)).status, 200);
  assert.deepEqual(get('zed').d, { name: 'ZED', no, account: true, openDep: 500, nat: 'Taiwan' }); assert.equal(get('own').d.name, 'MR ZED'); assert.equal(get('own').d.nat, 'Taiwan'); assert.equal(get('oth').d.name, 'ZED KOREAN');
  assert.equal(get('zed').rev, sql.prepare('SELECT rev FROM cage_meta WHERE id=1').get().rev, 'cage pages pick it up');
  const v2 = get('zed').version; await call('/members/' + no, 'PUT', { phone: '1' }, token); assert.equal(get('zed').version, v2, 'other fields do not touch the cage');
  // No nickname yet: the cage had the full name.
  const n2 = (await call('/members', 'POST', { surname: 'zoni', family_name: 'korean', confirm_duplicate: true }, token)).body.member_no;
  doc('zoni', { name: 'zoni korean', no: n2 }); await call('/members/' + n2, 'PUT', { nickname: 'zoni', family_name: '' }, token); assert.equal(get('zoni').d.name, 'zoni');
  sql.exec("DELETE FROM cage_docs WHERE id IN ('zed','own','oth','zoni')");
}
console.log('PASS members: auth, groups, create, import, PPM play time by number and nickname, no duplicates, group change keeps past hours, rewards by group at time, void, summary, unmatched link, audit, online registration closed, search, staff accounts, staff/manager roles with reward approval, photos, staff account management, master/manager/staff, member number change, six-digit numbers, link players still at the table, nationality, link guards and undo, cash-out and W/L, group members and corrections, nickname + nationality, smallest free number, remark on create, duplicate guard, merge, delete, delete session, edit session, sort by last play, move session, recover from PPM CSV, sync report + scheduled check, busy night (D1 100-parameter limit), retired group hidden, PPM name check, close-table check, manager edits need master approval, junket label, quick add from PPM');
