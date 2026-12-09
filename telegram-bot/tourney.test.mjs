// Tournament notices: the rules (tourneyStep), the wording, and one full minute-by-minute run with fake Telegram / API.
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import bot, { tourneyStep, tourneyText, tablesFor, SCHEMA } from './worker.js';

const MIN = 60e3, start = Date.UTC(2026, 11, 9, 5, 0); // 13:00 Manila
const base = { id: 7, name: 'Daily 1K', day: '2026-12-09', status: 'setup', startTime: '13:00', startAt: start, started: false, startedAt: null, running: false,
  idx: 0, label: 'Level 1', levelNo: 1, isBreak: false, blinds: '100 / 100 / 100', lateRegIdx: 8, lateRegLabel: 'Break 1', regOpen: true, regEndsAt: start + 135 * MIN,
  seated: 0, remaining: 0, waiting: 0, tableSeats: [9, 9, 9, 9], totalSeats: 36, guarantee: 50000, pool: 50000, buyin: 1200, stack: 20000 };
const keys = (r) => r.events.map((e) => e.key);

assert.equal(tablesFor(0, [9, 9]), 0); assert.equal(tablesFor(9, [9, 9, 9]), 1); assert.equal(tablesFor(10, [9, 9, 9]), 2); assert.equal(tablesFor(19, [9, 9, 9]), 3); assert.equal(tablesFor(28, [9, 9, 9, 9]), 4);

// ⓪ 2 hours before, once; ① 30 minutes before, once; not when first seen only 10 minutes before.
let r = tourneyStep(null, base, start - 121 * MIN); assert.deepEqual(keys(r), []);
r = tourneyStep(r.state, base, start - 120 * MIN); assert.deepEqual(keys(r), ['t120']);
assert.match(r.events[0].text, /^📣 Tournament today! Daily 1K starts in 2 hours \(13:00\)\.\n💰 Guaranteed Prize Pool: ₱50,000\n💵 Buy-in: ₱1,200 \(incl\. fee\)\n🎯 Starting Stack: 20,000/);
r = tourneyStep(r.state, base, start - 119 * MIN); assert.deepEqual(keys(r), []);
assert.deepEqual(keys(tourneyStep(null, base, start - 90 * MIN)), [], 'too late for the 2-hour notice');
r = tourneyStep(r.state, base, start - 31 * MIN); assert.deepEqual(keys(r), []);
r = tourneyStep(r.state, base, start - 30 * MIN); assert.deepEqual(keys(r), ['t30']);
assert.match(r.events[0].text, /Starting in 30 minutes!\nToday's Daily 1K kicks off at 13:00\.\n💰 Guaranteed Prize Pool: ₱50,000\n💵 Buy-in: ₱1,200 \(incl\. fee\)/);
r = tourneyStep(r.state, base, start - 29 * MIN); assert.deepEqual(keys(r), []);
assert.deepEqual(keys(tourneyStep(null, base, start - 10 * MIN)), []);

// ③ Tables 2, 3, 4 open at 10 / 19 / 28 seated players; 36 = full (replaces the table notice). Before the start too.
let st = r.state;
const at = (o, ms) => { const x = tourneyStep(st, { ...base, ...o }, ms); st = x.state; return x; };
assert.deepEqual(keys(at({ seated: 9 }, start - 5 * MIN)), []);
assert.deepEqual(keys(at({ seated: 10 }, start - 4 * MIN)), ['table2']);
assert.match(tourneyText.table({ ...base, seated: 10 }, 2), /opening our 2nd table/);
assert.deepEqual(keys(at({ seated: 10 }, start - 3 * MIN)), []);
assert.deepEqual(keys(at({ seated: 25 }, start - 2 * MIN)), ['table3']);

// ② Started with ≥ 5 seated: the start notice with the TV picture; Level 1 is not a level notice.
const run = { status: 'running', started: true, startedAt: start, running: true };
r = at({ ...run, seated: 25, remaining: 25 }, start + MIN);
assert.deepEqual(keys(r), ['start']); assert.equal(r.events[0].photo, 'https://everestpokerroom.com/tournament/display/?t=7');
assert.match(r.events[0].text, /has started!\n💰 Guaranteed Prize Pool: ₱50,000\n💵 Buy-in: ₱1,200 \(incl\. fee\) \| 🎯 Starting Stack: 20,000\n⏳ Late Registration: until 15:15 \(end of Break 1\)/);
r = at({ ...run, seated: 30, remaining: 30, levelNo: 2, idx: 1, label: 'Level 2' }, start + 16 * MIN);
assert.deepEqual(keys(r), ['table4', 'level2']); assert.equal(r.events[1].photo, 'https://everestpokerroom.com/tournament/display/?t=7');
assert.deepEqual(keys(at({ ...run, seated: 36, remaining: 36, levelNo: 2, idx: 1 }, start + 17 * MIN)), ['full']);
assert.deepEqual(keys(at({ ...run, seated: 35, remaining: 35, levelNo: 2, idx: 1 }, start + 18 * MIN)), []);
assert.deepEqual(keys(at({ ...run, seated: 36, remaining: 36, levelNo: 2, idx: 1 }, start + 19 * MIN)), [], 'full only once');

// ④ Level 3, 5, 7 (not 2, 4, 6, not breaks); ⑤ last call when Break 1 (late reg item) starts.
r = at({ ...run, seated: 34, remaining: 34, levelNo: 3, idx: 2, label: 'Level 3', blinds: '200 / 300 / 300' }, start + 31 * MIN);
assert.deepEqual(keys(r), ['level3']); assert.ok(r.events[0].photo); assert.match(r.events[0].text, /Daily 1K — Level 3 \(200 \/ 300 \/ 300\)\n34 players are still in the game\./);
assert.deepEqual(keys(at({ ...run, seated: 34, remaining: 34, levelNo: 4, idx: 3 }, start + 46 * MIN)), ['level4']);
assert.deepEqual(keys(at({ ...run, seated: 34, remaining: 34, levelNo: 5, idx: 4, label: 'Level 5' }, start + 61 * MIN)), ['level5']);
assert.deepEqual(keys(at({ ...run, seated: 33, remaining: 33, levelNo: 0, idx: 8, label: 'Break 1', isBreak: true, regEndsAt: start + 135 * MIN }, start + 120 * MIN)), ['last']);
assert.match(tourneyText.last({ ...base, regEndsAt: start + 135 * MIN }), /closes at 15:15\.[\s\S]*Today's 50-100 cash game/);
assert.deepEqual(keys(at({ ...run, seated: 30, remaining: 30, levelNo: 9, idx: 9, label: 'Level 9', regOpen: false }, start + 140 * MIN)), [], 'no level notices after late registration');

// Late reg on a level: the last call replaces that level's notice.
{
  let s2 = { t30: true, start: true, tables: 1, level: 4 };
  const x = tourneyStep(s2, { ...base, ...run, seated: 8, remaining: 8, lateRegIdx: 4, idx: 4, levelNo: 5, label: 'Level 5' }, start + 60 * MIN);
  assert.deepEqual(keys(x), ['last']); assert.equal(x.state.level, 5);
}
// Fewer than 5 at the start: the start notice waits for the 5th player; no level notice in the same minute.
{
  let x = tourneyStep({ t30: true }, { ...base, ...run, seated: 4, remaining: 4 }, start + MIN); assert.deepEqual(keys(x), []);
  x = tourneyStep(x.state, { ...base, ...run, seated: 5, remaining: 5, levelNo: 3, idx: 2 }, start + 35 * MIN); assert.deepEqual(keys(x), ['start']); assert.equal(x.state.level, 3);
}
// Bot switched on long after the start: nothing old is sent.
assert.deepEqual(keys(tourneyStep(null, { ...base, ...run, seated: 20, remaining: 20, levelNo: 5, idx: 4 }, start + 60 * MIN)), []);
// Free tournament without guarantee.
assert.match(tourneyText.t30({ ...base, buyin: 0, guarantee: 0, pool: 0 }), /kicks off at 13:00\.\n💵 Buy-in: FREE/);

/* ---------- full run: cron → queued jobs → Telegram (fake), picture with text fallback ---------- */
const sql = new DatabaseSync(':memory:');
for (const q of SCHEMA.split(';').map((x) => x.trim()).filter(Boolean)) sql.exec(q);
const stmt = (q) => { let a = []; return { bind(...v) { a = v; return this; }, async first() { return sql.prepare(q).get(...a) || null; }, async all() { return { results: sql.prepare(q).all(...a) }; }, async run() { const p = sql.prepare(q); if (/^\s*SELECT/i.test(q)) { p.all(...a); return {}; } p.run(...a); return {}; } }; };
const DB = { prepare: stmt, async batch(l) { sql.exec('BEGIN'); try { for (const s of l) await s.run(); sql.exec('COMMIT'); } catch (e) { sql.exec('ROLLBACK'); throw e; } } };
sql.exec("INSERT INTO bot_settings VALUES('connected','1'),('enabled','1')");
sql.exec("INSERT INTO bot_destinations VALUES('-100','channel','MidoriPoker')");
let view = { ...base, seated: 0 };
const ppm = { open: [false, false, false, false] };
const PPM_API = { fetch: async (url) => {
  if (url.includes('/tournament/notify')) return Response.json({ tournaments: [view] });
  if (url.includes('/lineup')) return Response.json({ tables: [] });
  return Response.json({ state: { tableOpen: ppm.open, occupied: [Array(9).fill(0), Array(9).fill(0), Array(9).fill(0), Array(9).fill(0)], tableTypes: ['NLH', 'NLH', 'NLH', 'NLH'], games: ['25/50', '25/50', '25/50', '25/50'] } });
} };
const sent = [];
let shotOk = true;
globalThis.fetch = async (url, opt = {}) => {
  url = String(url);
  if (url.includes('browser-rendering/screenshot')) {
    const b = JSON.parse(opt.body); assert.match(b.url, /^https:\/\/everestpokerroom\.com\/tournament\/display\/\?t=\d+$/); assert.equal(opt.headers.Authorization, 'Bearer render-token');
    return shotOk ? new Response(new Uint8Array([137, 80, 78, 71]), { headers: { 'Content-Type': 'image/png' } }) : new Response('{}', { status: 403, headers: { 'Content-Type': 'application/json' } });
  }
  const method = url.split('/').pop();
  if (method === 'sendPhoto') { const f = opt.body; sent.push({ method, chat: f.get('chat_id'), text: f.get('caption'), photo: f.get('photo').size }); }
  else sent.push({ method, chat: JSON.parse(opt.body).chat_id, text: JSON.parse(opt.body).text });
  return Response.json({ ok: true, result: {} });
};
const env = { DB, PPM_API, BOT_TOKEN: 'x', CF_ACCOUNT_ID: 'acc', CF_RENDER_TOKEN: 'render-token' };
const tick = async (ms) => { Date.now = () => ms; await bot.scheduled({}, env); };
const realNow = Date.now;
await tick(start - 30 * MIN);
assert.deepEqual(sent.map((x) => x.method), ['sendMessage']); assert.match(sent[0].text, /Starting in 30 minutes/); assert.equal(sent[0].chat, '-100');
await tick(start - 29 * MIN); assert.equal(sent.length, 1, 'no repeat');
view = { ...base, ...run, seated: 12, remaining: 12 };
await tick(start + MIN);
assert.deepEqual(sent.slice(1).map((x) => x.method).sort(), ['sendMessage', 'sendPhoto']);
assert.equal(sent.find((x) => x.method === 'sendPhoto').photo, 4);
assert.match(sent.find((x) => x.method === 'sendPhoto').text, /has started!/);
// Picture not possible → the start notice still goes out as text.
shotOk = false; sent.length = 0;
view = { ...base, ...run, startedAt: start + 9 * MIN, seated: 6, remaining: 6, id: 8 };
await tick(start + 10 * MIN);
assert.deepEqual(sent.map((x) => x.method), ['sendMessage']); assert.match(sent[0].text, /has started!/);
// /tourneyoff stops the tournament notices.
sql.exec("UPDATE bot_settings SET value='0' WHERE key='enabled'"); sent.length = 0;
view = { ...base, ...run, seated: 20, remaining: 20 };
await tick(start + 20 * MIN); assert.equal(sent.length, 0);
Date.now = realNow;
console.log('PASS telegram tournament notices: 2-hour and 30-min notices, start + TV picture (text fallback), new tables / full, every level until late reg closes (with picture), last call, no repeats');
