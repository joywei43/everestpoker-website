// Table posts, minute by minute through poll() with a fake Telegram and API: first at 5 players, kept from 3, short notice 05:00-11:59.
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { poll, SCHEMA, lateHours } from './worker.js';

const db = new DatabaseSync(':memory:'); db.exec(SCHEMA);
db.exec("INSERT INTO bot_settings VALUES('connected','1'),('enabled','1'),('tourney','0'); INSERT INTO bot_destinations VALUES('-1','channel','c'),('-2','group','g')");
const prep = (sql) => { const mk = (a) => ({ bind: (...b) => mk(b), first: async () => db.prepare(sql).get(...a) ?? null, all: async () => ({ results: db.prepare(sql).all(...a) }), run: async () => db.prepare(sql).run(...a) }); return mk([]); };
const DB = { prepare: prep, batch: async (l) => { for (const s of l) await s.run(); } };
let players = 0, open = false, sent = [], clock = 0;
const PPM_API = { fetch: async (url) => url.includes('/lineup') ? new Response('{}', { status: 500 }) : Response.json({ state: { tableOpen: [false, open, false, false], tableTypes: ['NLH', 'PLO', 'NLH', 'NLH'], games: ['25 / 50', '50 / 100', '50 / 100', '50 / 100'],
  occupied: [0, 1, 2, 3].map((i) => Array.from({ length: 9 }, (_, s) => i === 1 && s < players ? 1 : 0)) } }) };
globalThis.fetch = async (url, o) => { const b = JSON.parse(o.body); sent.push({ at: clock, chat: b.chat_id, text: b.text, method: url.split('/').pop(), id: b.message_id }); return Response.json({ ok: true, result: {} }); };
const real = Date.now; Date.now = () => clock;
const T = (d, h, m = 0) => Date.UTC(2026, 11, d, h - 8, m);
const run = async (from, to, n, isOpen = true) => { players = n; open = isOpen; sent = []; for (clock = from; clock < to; clock += 60e3) await poll({ DB, PPM_API, BOT_TOKEN: 'x' }); return sent.filter((x) => x.chat === '-1'); };

assert.equal(lateHours(T(27, 4, 59) / 1000), false); assert.equal(lateHours(T(27, 5) / 1000), true); assert.equal(lateHours(T(27, 11, 59) / 1000), true); assert.equal(lateHours(T(27, 12) / 1000), false);
let c = await run(T(26, 20), T(26, 21), 4); assert.equal(c.length, 0, 'not before 5 players');
c = await run(T(26, 21), T(26, 21, 25), 5); assert.equal(c.length, 1); assert.match(c[0].text, /5 Players Seated/);
c = await run(T(26, 21, 25), T(26, 23, 25), 3); assert.ok(c.length >= 3 && c.length <= 4, 'kept at 3: ' + c.length); assert.match(c[0].text, /3 Players Seated\n\(6 SEATS OPEN \)/);
assert.ok(sent.filter((x) => x.chat === '-2').length >= 1, 'group too');
c = await run(T(26, 23, 25), T(27, 0, 30), 2); assert.equal(c.length, 0, 'silent at 2');
c = await run(T(27, 0, 30), T(27, 1, 5), 3); assert.ok(c.length >= 1, 'back at 3');
c = await run(T(27, 1, 5), T(27, 5), 2); assert.equal(c.length, 0);
c = await run(T(27, 5), T(27, 7), 2); assert.ok(c.length >= 3 && c.length <= 4, 'late notice: ' + c.length);
assert.match(c[0].text, /TABLE WITH ACTION/); assert.match(c[0].text, /50-100 PLO – 1 TABLE\n/); assert.match(c[0].text, /SEAT OPEN NOW/); assert.doesNotMatch(c[0].text, /Player/);
console.log(c[0].text);
c = await run(T(27, 7), T(27, 7, 40), 9); assert.ok(c.length >= 1); assert.match(c[0].text, /TABLE FULL – JOIN THE WAITING LIST/);
c = await run(T(27, 7, 40), T(27, 8, 40), 0); assert.equal(c.length, 0, 'open but empty: nothing');
c = await run(T(27, 8, 40), T(27, 9, 30), 0, false); assert.equal(c.length, 1); assert.match(c[0].text, /THANK YOU/);
c = await run(T(27, 9, 30), T(27, 9, 35), 1); assert.equal(c.length, 1, 'reopened table announced at once in the late hours');
c = await run(T(27, 11, 50), T(27, 13), 3); assert.ok(c.length >= 2); assert.match(c.at(-1).text, /3 Players Seated/);
// One-time notice of 27 Dec: the wrong thank-you is deleted from the channel first, then one notice to each chat that got it.
{ const i = c.findIndex((x) => x.method === 'deleteMessage'), n = c.filter((x) => /STILL OPEN/.test(x.text)); assert.ok(i >= 0 && i < c.indexOf(n[0])); assert.equal(n.length, 1); assert.equal(c[i].id, 1505);
  assert.equal(sent.filter((x) => x.chat === '-2' && /STILL OPEN/.test(x.text)).length, 1); assert.equal(sent.filter((x) => x.method === 'deleteMessage').length, 1); }
Date.now = real; console.log('table posts ok');
