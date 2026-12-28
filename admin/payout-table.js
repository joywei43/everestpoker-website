// Payout table for PAGCOR: one A4 picture with the payout % and the prizes of several tournaments side by side.
// Used by Admin → Tournament Report → Payout table. Data: GET /tournament/payout-table.
const PER_SHEET = 5, W = 1654, H = 2339, M = 140;
const FONT = '"DejaVu Sans","Helvetica Neue",Arial,sans-serif';
const num = (n) => Math.round(Number(n) || 0).toLocaleString('en-US');
const ord = (n) => n + (n % 100 > 10 && n % 100 < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th');
const and = (l) => (l.length < 2 ? l.join('') : l.slice(0, -1).join(', ') + ' and ' + l[l.length - 1]);
const dt = (day, o) => new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', ...o }).format(new Date(day + 'T00:00:00Z'));
export const dayLabel = (day) => dt(day, { month: 'short', day: 'numeric' });
const valueOf = (p) => p.cash + p.prizes.reduce((a, x) => a + x.value, 0);
export const totalOf = (t) => t.places.reduce((a, p) => a + valueOf(p), 0);
const share = (v, total) => (total ? Math.round(v / total * 1000) / 10 : 0);
export function defaultTitle(list) {
  const names = [...new Set(list.map((t) => t.name))];
  return names.length && names.length < 3 ? names.join(' & ') : 'Tournament payouts';
}
export function rangeText(list) {
  const d = list.map((t) => t.day).sort(), a = d[0], b = d[d.length - 1], D = (x) => Number(x.slice(8)), Mo = (x) => dt(x, { month: 'long' }), Y = (x) => x.slice(0, 4);
  if (a === b) return `${D(a)} ${Mo(a)} ${Y(a)}`;
  if (a.slice(0, 7) === b.slice(0, 7)) return `${D(a)}–${D(b)} ${Mo(b)} ${Y(b)}`;
  return `${D(a)} ${Mo(a)}${Y(a) === Y(b) ? '' : ' ' + Y(a)} – ${D(b)} ${Mo(b)} ${Y(b)}`;
}
// The words under each table, made from the numbers.
export function notes(list) {
  const one = [`Entries = ${list.every((t) => t.free) ? 'free ' : ''}buy-ins + re-entries; add-ons not counted.`], two = [];
  const nonCash = list.some((t) => t.places.some((p) => p.prizes.length));
  if (nonCash) one.push('Percentages include the value of tickets and other non-cash prizes.');
  const off = list.map((t) => [t, Math.round(t.places.reduce((a, p) => a + share(valueOf(p), totalOf(t)), 0) * 10) / 10]).filter(([t, s]) => t.places.length && totalOf(t) && s !== 100);
  if (off.length) one.push(`Rounded, so ${and(off.map(([t, s]) => `${dayLabel(t.day)} adds up to ${s}%`))}.`);
  if (nonCash) {
    const v = new Map(); for (const t of list) for (const p of t.places) for (const x of p.prizes) if (x.kind === 'ticket' && x.value) v.set(x.note + '|' + x.value, x);
    if (v.size) two.push(`Ticket value: ${[...v.values()].map((x) => `${x.note} ₱${num(x.value)}`).join('; ')}.`);
    two.push('Total prizes = cash + value of non-cash prizes.');
  }
  for (const t of list) { const gap = t.pool - totalOf(t); if (gap) two.push(`${dayLabel(t.day)} prize pool was ₱${num(t.pool)}, ₱${num(Math.abs(gap))} ${gap > 0 ? 'more' : 'less'} than the prizes recorded.`); }
  const g = new Map(); for (const t of list) if (t.guarantee && t.pool === t.guarantee) g.set(t.guarantee, [...(g.get(t.guarantee) || []), dayLabel(t.day)]);
  for (const [k, days] of g) two.push(`${and(days)} paid at the ₱${num(k)} guarantee.`);
  for (const t of list) {
    const w = [['buyins', 'buy-ins'], ['rebuys', 're-entries'], ['addons', 'add-ons']].filter(([k]) => ticketsOf(t, k)).map(([k, l]) => `${num(ticketsOf(t, k))} of ${num(t[k])} ${l}`);
    if (w.length) two.push(`${dayLabel(t.day)}: ${and(w)} were paid with tournament tickets, no cash received.`);
  }
  if (list.some((t) => t.doubles)) two.push('A Double Add-on counts as 2 add-ons.');
  return [one.join(' '), two.join(' ')];
}
// Paid with a ticket: no cash was received for these.
const ticketsOf = (t, k) => (t.tickets && t.tickets[k]) || 0;
const byTicket = (t, k) => (ticketsOf(t, k) ? [{ small: `${num(ticketsOf(t, k))} by ticket (no cash)` }] : []);
// Both tables as rows of text; a cell is a list of lines.
export function tables(list) {
  const names = new Set(list.map((t) => t.name)).size > 1, max = Math.max(0, ...list.map((t) => t.places.length)), places = Array.from({ length: max }, (_, i) => i);
  const head = [{ kind: 'head', label: 'ENTRIES', cells: list.map((t) => [num(t.entries), dayLabel(t.day), ...(names ? [{ small: t.name }] : [])]) },
    { kind: 'paid', label: 'PLACES PAID', cells: list.map((t) => [num(t.places.length)]) }];
  const prize = (p) => (!p ? [] : p.prizes.length ? [...(p.cash ? [num(p.cash)] : []), ...p.prizes.map((x) => (x.kind === 'ticket' ? (p.cash ? '+ Ticket' : 'Ticket') : { small: x.note })), ...p.prizes.filter((x) => x.kind !== 'ticket' && x.value).map((x) => num(x.value))] : [num(p.cash)]);
  const allFree = list.every((t) => t.free);
  return [
    [...head, ...places.map((i) => ({ label: ord(i + 1), cells: list.map((t) => (t.places[i] ? [share(valueOf(t.places[i]), totalOf(t)) + '%'] : [])) }))],
    [...head, ...places.map((i) => ({ label: ord(i + 1), cells: list.map((t) => prize(t.places[i])) })),
      { kind: 'total', label: list.some((t) => t.places.some((p) => p.prizes.length)) ? 'Total prizes' : 'Total paid', cells: list.map((t) => [num(totalOf(t))]) },
      { label: allFree ? 'Free buy-ins' : 'Buy-ins', cells: list.map((t) => [num(t.buyins) + (t.free && !allFree ? ' (free)' : ''), ...byTicket(t, 'buyins')]) },
      { label: 'Re-entries', cells: list.map((t) => [num(t.rebuys), ...byTicket(t, 'rebuys')]) }, { label: 'Add-ons', cells: list.map((t) => [num(t.addons), ...byTicket(t, 'addons')]) }],
  ];
}
function wrap(g, text, width) {
  const out = []; let line = '';
  for (const w of String(text).split(/\s+/)) { const next = line ? line + ' ' + w : w; if (line && g.measureText(next).width > width) { out.push(line); line = w; } else line = next; }
  return line ? [...out, line] : out;
}
function paint(g, list, title, height, dry) {
  const font = (px, bold) => { g.font = `${bold ? 'bold ' : ''}${px}px ${FONT}`; }, width = W - 2 * M;
  const label = Math.min(334, width * 0.25), col = (width - label) / list.length;
  g.textBaseline = 'middle'; g.fillStyle = '#fff'; if (!dry) g.fillRect(0, 0, W, height);
  const put = (t, x, y, align, color) => { if (dry) return; g.textAlign = align; g.fillStyle = color; g.fillText(t, x, y); };
  let y = 130; font(50, true);
  for (const l of wrap(g, title, width)) { put(l, M, y + 26, 'left', '#000'); y += 62; }
  font(30); put(`Everest Poker Room · ${rangeText(list)}`, M, y + 26, 'left', '#555'); y += 90;
  const T = tables(list), N = notes(list);
  ['PAYOUT STRUCTURE (% of prizes)', 'PRIZES PAID (₱)'].forEach((h, k) => {
    font(33, true); put(h, M, y + 16, 'left', '#000'); y += 56;
    for (const r of T[k]) {
      const cells = r.cells.map((c) => c.flatMap((l) => { if (typeof l === 'string') return [{ t: l, px: 30 }]; font(22, r.kind === 'head'); return wrap(g, l.small, col - 20).map((t) => ({ t, px: 22 })); }));
      const tall = (c) => c.reduce((a, l) => a + (l.px === 30 ? 37 : 28), 0), h2 = Math.max(60, ...cells.map((c) => tall(c) + 22));
      const bg = r.kind === 'head' ? '#ffeb3b' : r.kind === 'paid' ? '#c9727c' : '#fff', bold = !!r.kind;
      const box = (x, w) => { if (dry) return; g.fillStyle = bg; g.fillRect(x, y, w, h2); g.strokeStyle = '#777'; g.lineWidth = 2; g.strokeRect(x, y, w, h2); };
      box(M, label); font(30, true); put(r.label, M + label / 2, y + h2 / 2, 'center', '#222');
      cells.forEach((c, i) => { const x = M + label + i * col; box(x, col); let ty = y + (h2 - tall(c)) / 2; for (const l of c) { const lh = l.px === 30 ? 37 : 28; font(l.px, bold); put(l.t, x + col / 2, ty + lh / 2, 'center', '#222'); ty += lh; } });
      y += h2;
    }
    y += 22; font(23); for (const l of wrap(g, N[k], width)) { put(l, M, y + 16, 'left', '#555'); y += 34; } y += 50;
  });
  return y;
}
// One canvas per 5 tournaments; A4 shape, longer only when there are many paid places.
export function drawSheets(list, title) {
  const out = [];
  for (let i = 0; i < list.length; i += PER_SHEET) {
    const part = list.slice(i, i + PER_SHEET), c = document.createElement('canvas'); c.width = W; c.height = 10;
    const h = Math.max(H, Math.ceil(paint(c.getContext('2d'), part, title || defaultTitle(list), 10, true)) + 60);
    c.height = h; paint(c.getContext('2d'), part, title || defaultTitle(list), h, false); out.push(c);
  }
  return out;
}
