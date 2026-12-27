// MIDORI's box collected before the close: slip, whole business day, carry, and the day-by-day comparisons (functions taken from index.html).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const src = readFileSync(new URL('./index.html', import.meta.url), 'utf8');
for (const m of src.matchAll(/<script(?![^>]*src=)[^>]*>([\s\S]*?)<\/script>/g)) if (!/type="module"|importmap|json/.test(m[0].slice(0, 80))) new Function(m[1]); // the page still parses
const line = (st) => { const i = src.indexOf(st); if (i < 0) throw new Error('missing ' + st); return src.slice(i, src.indexOf('\n', i)); };
const block = (a, b) => { const i = src.indexOf(a), j = src.indexOf(b, i); if (i < 0 || j < 0) throw new Error('missing ' + a); return src.slice(i, j); };
const code = [line('const TABLES='), line('const num=v'), line('const round2='), line('const addDay='), line('const pesoE='), line('const midSum='), block('const midClean=', '/* What a business day'), line('const bbSplit='), line('function boxCarryInto('), line('function bbDayOf('), line('function midoriDayTotal('), line('function midoriSlipTotal('), block('function unsettled(', "const OP_TOP") .split('\n').slice(0, 3).join('\n'), block('function chipDiffs(', 'function vChipDiffs'), block('function buybackDays(', 'const RAKEBACK')].join('\n');
const T = new Function('S', 'E', `const esc=x=>x,z=n=>String(n).padStart(2,'0'),CHIP100_FROM='2026-01-01',liveEntries=()=>E,settings=()=>({openDate:'2026-12-01',open:{}}),bizDay=()=>'2026-12-28',prevBizDay=()=>'2026-12-27';${code};return {midBuild,midAfter,midSlip,midTot,midAdd,unsettled,chipDiffs,buybackDays,boxCarryInto,midoriSlipTotal}`);
const S = { midori: {}, counts: [] }, E = [], F = T(S, E);
const a = '2026-12-26', b = '2026-12-27', slip = { rake: { PO2: 73975 }, bbj: { PO2: 16300 } };
S.midori[a] = F.midBuild(a, slip, '05:00', F.midAfter({ rake: { PO2: '20,000' }, bbj: { PO2: '4000' } }, slip, null));
assert.deepEqual(F.midTot(S.midori[a]), { r: 93975, b: 20300, t: 114275 }); assert.equal(S.midori[a].rake.PO2, 93975);
assert.equal(F.midoriSlipTotal(a).t, 90275, 'buyback = the slip only'); assert.equal(F.boxCarryInto(b), 24000);
E.push({ type: 'chip_short', date: a, amount: 114300 }, { type: 'buyback', date: b, chipsDay: a, amount: 90275, boxLeft: 24025 });
assert.deepEqual(F.unsettled(), { amt: 24000, rows: [{ d: a, md: 114275, bought: 90275, left: 24000 }] }, 'the rest waits in the box');
assert.equal(F.chipDiffs().find((x) => x.d === a).diff, 100, 'real chip difference, not the chips still in the box');
// Next day: MIDORI's slip holds the 24,000 too.
assert.throws(() => F.midBuild(b, { rake: { PO2: 100 }, bbj: {} }, null, null), /must include/);
S.midori[b] = F.midBuild(b, { rake: { PO2: 70000 }, bbj: { PO2: 14000 } }, null, null);
assert.deepEqual(F.midTot(S.midori[b]), { r: 50000, b: 10000, t: 60000 }, 'own day only'); assert.equal(F.midoriSlipTotal(b).t, 84000);
E.push({ type: 'chip_short', date: b, amount: 60000 }, { type: 'buyback', date: '2026-12-28', chipsDay: b, amount: 84000 });
assert.equal(F.unsettled().amt, 0); assert.equal(F.chipDiffs().find((x) => x.d === b).diff, 0);
assert.equal(F.buybackDays().find((x) => x.d === b).left, 0); assert.equal(F.buybackDays().find((x) => x.d === a).left, 25);
// Whole day already in the Operation Report: what came after is worked out; nothing known → null; only one typed → refused.
assert.deepEqual(F.midAfter({}, slip, { rake: { PO2: 93975 }, bbj: { ALL: 20300 } }), { rake: { PO2: 20000 }, bbj: { ALL: 4000 } });
assert.equal(F.midAfter({}, slip, null), null); assert.throws(() => F.midAfter({ rake: { PO2: 5 } }, slip, null), /both/);
// Totals only, no tables. And a day without any split is stored as before.
assert.deepEqual(F.midBuild('2026-12-20', { rake: { ALL: 500 }, bbj: { ALL: 60 } }, null, null), { rake: { ALL: 500 }, bbj: { ALL: 60 } });
assert.deepEqual(F.midSlip({ rake: { ALL: 500 }, bbj: {} }), { rake: { ALL: 500 }, bbj: {} });
// Saved by the first version (cut without amounts): still the slip.
S.midori['2026-12-15'] = { rake: { ALL: 900 }, bbj: { ALL: 100 }, cut: { at: '05:00' } }; assert.equal(F.midoriSlipTotal('2026-12-15').t, 1000);
console.log('PASS cage MIDORI split: buyback = slip, business day = whole day, carry into the next slip, chip differences');
