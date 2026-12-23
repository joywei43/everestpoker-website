// Everest tournament rules, shared by the tournament pages, the TV display and the API (backend/tournament.mjs).
// Pure functions only: no DOM, no database. Money is whole pesos. Times are milliseconds.

/* ---------------- ITM templates ---------------- */
// The paid-places base is Buy-ins + Re-Entries (add-ons do not count). Example: 15% of (50 buy-ins + 50 re-entries) = 15 places.
export const ITM_TEMPLATES = [
  { id: 'p7', name: '7% · round up', pct: 7, round: 'up' },
  { id: 'p8', name: '8% · round up', pct: 8, round: 'up' },
  { id: 'p10', name: '10% · round up', pct: 10, round: 'up' },
  { id: 'p12', name: '12% · round up', pct: 12, round: 'up' },
  { id: 'p15', name: '15% · round down', pct: 15, round: 'down' },
  { id: 'custom', name: 'Fixed number of places' },
];

export function paidPlaces(entries, itm = {}) {
  const n = Math.max(0, Math.floor(Number(entries) || 0));
  if (!n) return 0;
  const min = Math.max(1, Math.floor(Number(itm.min) || 1));
  if (itm.template === 'custom') return Math.min(n, Math.max(1, Math.floor(Number(itm.places) || 1)));
  const t = ITM_TEMPLATES.find((x) => x.id === itm.template) || ITM_TEMPLATES[1];
  const x = Math.round(n * t.pct / 100 * 1e6) / 1e6; // 0.07 × 100 = 7.000000000000001 must stay 7
  const p = t.round === 'down' ? Math.floor(x) : Math.ceil(x);
  return Math.min(n, Math.max(min, p));
}

// Fixed payout chart (percent of the cash prize pool) for 1–60 paid places, used by every ITM template.
// 1–10 are set by hand. From 11 on, 1st–9th keep the shape of the 10-place row; from 10th on, places go in groups of
// three sharing one amount, each group 85% of the group above (95% from 31st on, so the min-cash stays above a buy-in);
// the row is scaled to 100% with one decimal. From 11 on, one more paid place never raises any place's percent.
// Above 60 places the same rule continues (computed).
export const PAYOUT_CHART = {
  1: [100], 2: [65, 35], 3: [50, 30, 20], 4: [45, 27, 17, 11], 5: [40, 25, 16, 11, 8], 6: [37, 23, 15, 11, 8, 6],
  7: [35, 22, 14, 10, 8, 6, 5], 8: [33, 20, 13.5, 10, 8, 6.5, 5, 4], 9: [31, 19, 13, 10, 8, 6.5, 5, 4, 3.5],
  10: [30, 18, 12, 9.5, 7.5, 6, 5, 4.5, 4, 3.5],
  11: [29, 17.4, 11.6, 9.2, 7.2, 5.8, 4.8, 4.3, 3.9, 3.4, 3.4],
  12: [28, 16.8, 11.2, 8.9, 7, 5.6, 4.7, 4.2, 3.7, 3.3, 3.3, 3.3],
  13: [27.3, 16.4, 10.9, 8.6, 6.8, 5.5, 4.5, 4.1, 3.6, 3.2, 3.2, 3.2, 2.7],
  14: [26.8, 15.9, 10.6, 8.4, 6.6, 5.3, 4.4, 4, 3.5, 3.1, 3.1, 3.1, 2.6, 2.6],
  15: [25.7, 15.5, 10.4, 8.2, 6.5, 5.2, 4.3, 3.9, 3.5, 3, 3, 3, 2.6, 2.6, 2.6],
  16: [25.3, 15.2, 10.1, 8, 6.3, 5.1, 4.2, 3.8, 3.4, 3, 3, 3, 2.5, 2.5, 2.5, 2.1],
  17: [24.6, 14.9, 9.9, 7.9, 6.2, 5, 4.1, 3.7, 3.3, 2.9, 2.9, 2.9, 2.5, 2.5, 2.5, 2.1, 2.1],
  18: [24.6, 14.6, 9.7, 7.7, 6.1, 4.9, 4, 3.6, 3.2, 2.8, 2.8, 2.8, 2.4, 2.4, 2.4, 2, 2, 2],
  19: [23.7, 14.3, 9.5, 7.6, 6, 4.8, 4, 3.6, 3.2, 2.8, 2.8, 2.8, 2.4, 2.4, 2.4, 2, 2, 2, 1.7],
  20: [23.6, 14.1, 9.4, 7.4, 5.9, 4.7, 3.9, 3.5, 3.1, 2.7, 2.7, 2.7, 2.3, 2.3, 2.3, 2, 2, 2, 1.7, 1.7],
  21: [23, 13.9, 9.2, 7.3, 5.8, 4.6, 3.8, 3.5, 3.1, 2.7, 2.7, 2.7, 2.3, 2.3, 2.3, 1.9, 1.9, 1.9, 1.7, 1.7, 1.7],
  22: [22.6, 13.7, 9.1, 7.2, 5.7, 4.6, 3.8, 3.4, 3, 2.7, 2.7, 2.7, 2.3, 2.3, 2.3, 1.9, 1.9, 1.9, 1.6, 1.6, 1.6, 1.4],
  23: [22.5, 13.5, 9, 7.1, 5.6, 4.5, 3.7, 3.4, 3, 2.6, 2.6, 2.6, 2.2, 2.2, 2.2, 1.9, 1.9, 1.9, 1.6, 1.6, 1.6, 1.4, 1.4],
  24: [22.1, 13.3, 8.9, 7, 5.5, 4.4, 3.7, 3.3, 3, 2.6, 2.6, 2.6, 2.2, 2.2, 2.2, 1.9, 1.9, 1.9, 1.6, 1.6, 1.6, 1.3, 1.3, 1.3],
  25: [21.9, 13.1, 8.8, 6.9, 5.5, 4.4, 3.6, 3.3, 2.9, 2.6, 2.6, 2.6, 2.2, 2.2, 2.2, 1.8, 1.8, 1.8, 1.6, 1.6, 1.6, 1.3, 1.3, 1.3, 1.1],
  26: [21.9, 13, 8.7, 6.9, 5.4, 4.3, 3.6, 3.2, 2.9, 2.5, 2.5, 2.5, 2.1, 2.1, 2.1, 1.8, 1.8, 1.8, 1.6, 1.6, 1.6, 1.3, 1.3, 1.3, 1.1, 1.1],
  27: [21.5, 12.8, 8.6, 6.8, 5.4, 4.3, 3.6, 3.2, 2.9, 2.5, 2.5, 2.5, 2.1, 2.1, 2.1, 1.8, 1.8, 1.8, 1.5, 1.5, 1.5, 1.3, 1.3, 1.3, 1.1, 1.1, 1.1],
  28: [21.3, 12.7, 8.5, 6.7, 5.3, 4.2, 3.5, 3.2, 2.8, 2.5, 2.5, 2.5, 2.1, 2.1, 2.1, 1.8, 1.8, 1.8, 1.5, 1.5, 1.5, 1.3, 1.3, 1.3, 1.1, 1.1, 1.1, 0.9],
  29: [20.6, 12.6, 8.4, 6.7, 5.3, 4.2, 3.5, 3.2, 2.8, 2.5, 2.5, 2.5, 2.1, 2.1, 2.1, 1.8, 1.8, 1.8, 1.5, 1.5, 1.5, 1.3, 1.3, 1.3, 1.1, 1.1, 1.1, 0.9, 0.9],
  30: [20.5, 12.5, 8.3, 6.6, 5.2, 4.2, 3.5, 3.1, 2.8, 2.4, 2.4, 2.4, 2.1, 2.1, 2.1, 1.8, 1.8, 1.8, 1.5, 1.5, 1.5, 1.3, 1.3, 1.3, 1.1, 1.1, 1.1, 0.9, 0.9, 0.9],
  31: [20.3, 12.4, 8.3, 6.5, 5.2, 4.1, 3.4, 3.1, 2.8, 2.4, 2.4, 2.4, 2.1, 2.1, 2.1, 1.7, 1.7, 1.7, 1.5, 1.5, 1.5, 1.3, 1.3, 1.3, 1.1, 1.1, 1.1, 0.9, 0.9, 0.9, 0.9],
  32: [20.1, 12.3, 8.2, 6.5, 5.1, 4.1, 3.4, 3.1, 2.7, 2.4, 2.4, 2.4, 2, 2, 2, 1.7, 1.7, 1.7, 1.5, 1.5, 1.5, 1.3, 1.3, 1.3, 1.1, 1.1, 1.1, 0.9, 0.9, 0.9, 0.9, 0.9],
  33: [19.9, 12.2, 8.1, 6.4, 5.1, 4.1, 3.4, 3, 2.7, 2.4, 2.4, 2.4, 2, 2, 2, 1.7, 1.7, 1.7, 1.5, 1.5, 1.5, 1.2, 1.2, 1.2, 1.1, 1.1, 1.1, 0.9, 0.9, 0.9, 0.9, 0.9, 0.9],
  34: [19.7, 12.1, 8.1, 6.4, 5, 4, 3.4, 3, 2.7, 2.4, 2.4, 2.4, 2, 2, 2, 1.7, 1.7, 1.7, 1.5, 1.5, 1.5, 1.2, 1.2, 1.2, 1.1, 1.1, 1.1, 0.9, 0.9, 0.9, 0.8, 0.8, 0.8, 0.8],
  35: [19.6, 12, 8, 6.3, 5, 4, 3.3, 3, 2.7, 2.3, 2.3, 2.3, 2, 2, 2, 1.7, 1.7, 1.7, 1.5, 1.5, 1.5, 1.2, 1.2, 1.2, 1.1, 1.1, 1.1, 0.9, 0.9, 0.9, 0.8, 0.8, 0.8, 0.8, 0.8],
  36: [19.6, 11.9, 7.9, 6.3, 5, 4, 3.3, 3, 2.7, 2.3, 2.3, 2.3, 2, 2, 2, 1.7, 1.7, 1.7, 1.4, 1.4, 1.4, 1.2, 1.2, 1.2, 1, 1, 1, 0.9, 0.9, 0.9, 0.8, 0.8, 0.8, 0.8, 0.8, 0.8],
  37: [19.4, 11.8, 7.9, 6.2, 4.9, 3.9, 3.3, 3, 2.6, 2.3, 2.3, 2.3, 2, 2, 2, 1.7, 1.7, 1.7, 1.4, 1.4, 1.4, 1.2, 1.2, 1.2, 1, 1, 1, 0.9, 0.9, 0.9, 0.8, 0.8, 0.8, 0.8, 0.8, 0.8, 0.7],
  38: [19.3, 11.7, 7.8, 6.2, 4.9, 3.9, 3.3, 2.9, 2.6, 2.3, 2.3, 2.3, 1.9, 1.9, 1.9, 1.7, 1.7, 1.7, 1.4, 1.4, 1.4, 1.2, 1.2, 1.2, 1, 1, 1, 0.9, 0.9, 0.9, 0.8, 0.8, 0.8, 0.8, 0.8, 0.8, 0.7, 0.7],
  39: [19.3, 11.6, 7.8, 6.1, 4.8, 3.9, 3.2, 2.9, 2.6, 2.3, 2.3, 2.3, 1.9, 1.9, 1.9, 1.6, 1.6, 1.6, 1.4, 1.4, 1.4, 1.2, 1.2, 1.2, 1, 1, 1, 0.9, 0.9, 0.9, 0.8, 0.8, 0.8, 0.8, 0.8, 0.8, 0.7, 0.7, 0.7],
  40: [19.3, 11.6, 7.7, 6.1, 4.8, 3.9, 3.2, 2.9, 2.6, 2.2, 2.2, 2.2, 1.9, 1.9, 1.9, 1.6, 1.6, 1.6, 1.4, 1.4, 1.4, 1.2, 1.2, 1.2, 1, 1, 1, 0.8, 0.8, 0.8, 0.8, 0.8, 0.8, 0.8, 0.8, 0.8, 0.7, 0.7, 0.7, 0.7],
  41: [19, 11.5, 7.6, 6.1, 4.8, 3.8, 3.2, 2.9, 2.5, 2.2, 2.2, 2.2, 1.9, 1.9, 1.9, 1.6, 1.6, 1.6, 1.4, 1.4, 1.4, 1.2, 1.2, 1.2, 1, 1, 1, 0.8, 0.8, 0.8, 0.8, 0.8, 0.8, 0.8, 0.8, 0.8, 0.7, 0.7, 0.7, 0.7, 0.7],
  42: [18.7, 11.4, 7.6, 6, 4.7, 3.8, 3.2, 2.8, 2.5, 2.2, 2.2, 2.2, 1.9, 1.9, 1.9, 1.6, 1.6, 1.6, 1.4, 1.4, 1.4, 1.2, 1.2, 1.2, 1, 1, 1, 0.8, 0.8, 0.8, 0.8, 0.8, 0.8, 0.8, 0.8, 0.8, 0.7, 0.7, 0.7, 0.7, 0.7, 0.7],
  43: [18.7, 11.3, 7.5, 6, 4.7, 3.8, 3.1, 2.8, 2.5, 2.2, 2.2, 2.2, 1.9, 1.9, 1.9, 1.6, 1.6, 1.6, 1.4, 1.4, 1.4, 1.1, 1.1, 1.1, 1, 1, 1, 0.8, 0.8, 0.8, 0.8, 0.8, 0.8, 0.8, 0.8, 0.8, 0.7, 0.7, 0.7, 0.7, 0.7, 0.7, 0.6],
  44: [18.5, 11.3, 7.5, 5.9, 4.7, 3.8, 3.1, 2.8, 2.5, 2.2, 2.2, 2.2, 1.9, 1.9, 1.9, 1.6, 1.6, 1.6, 1.3, 1.3, 1.3, 1.1, 1.1, 1.1, 1, 1, 1, 0.8, 0.8, 0.8, 0.8, 0.8, 0.8, 0.8, 0.8, 0.8, 0.7, 0.7, 0.7, 0.7, 0.7, 0.7, 0.6, 0.6],
  45: [18.4, 11.2, 7.5, 5.9, 4.7, 3.7, 3.1, 2.8, 2.5, 2.2, 2.2, 2.2, 1.9, 1.9, 1.9, 1.6, 1.6, 1.6, 1.3, 1.3, 1.3, 1.1, 1.1, 1.1, 1, 1, 1, 0.8, 0.8, 0.8, 0.8, 0.8, 0.8, 0.7, 0.7, 0.7, 0.7, 0.7, 0.7, 0.7, 0.7, 0.7, 0.6, 0.6, 0.6],
  46: [18.4, 11.1, 7.4, 5.9, 4.6, 3.7, 3.1, 2.8, 2.5, 2.2, 2.2, 2.2, 1.8, 1.8, 1.8, 1.6, 1.6, 1.6, 1.3, 1.3, 1.3, 1.1, 1.1, 1.1, 1, 1, 1, 0.8, 0.8, 0.8, 0.8, 0.8, 0.8, 0.7, 0.7, 0.7, 0.7, 0.7, 0.7, 0.7, 0.7, 0.7, 0.6, 0.6, 0.6, 0.6],
  47: [18.3, 11, 7.4, 5.8, 4.6, 3.7, 3.1, 2.8, 2.5, 2.1, 2.1, 2.1, 1.8, 1.8, 1.8, 1.6, 1.6, 1.6, 1.3, 1.3, 1.3, 1.1, 1.1, 1.1, 1, 1, 1, 0.8, 0.8, 0.8, 0.8, 0.8, 0.8, 0.7, 0.7, 0.7, 0.7, 0.7, 0.7, 0.7, 0.7, 0.7, 0.6, 0.6, 0.6, 0.6, 0.6],
  48: [18.3, 11, 7.3, 5.8, 4.6, 3.7, 3.1, 2.7, 2.4, 2.1, 2.1, 2.1, 1.8, 1.8, 1.8, 1.5, 1.5, 1.5, 1.3, 1.3, 1.3, 1.1, 1.1, 1.1, 1, 1, 1, 0.8, 0.8, 0.8, 0.8, 0.8, 0.8, 0.7, 0.7, 0.7, 0.7, 0.7, 0.7, 0.7, 0.7, 0.7, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6],
  49: [18.3, 10.9, 7.3, 5.8, 4.6, 3.6, 3, 2.7, 2.4, 2.1, 2.1, 2.1, 1.8, 1.8, 1.8, 1.5, 1.5, 1.5, 1.3, 1.3, 1.3, 1.1, 1.1, 1.1, 0.9, 0.9, 0.9, 0.8, 0.8, 0.8, 0.8, 0.8, 0.8, 0.7, 0.7, 0.7, 0.7, 0.7, 0.7, 0.7, 0.7, 0.7, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6],
  50: [18.3, 10.9, 7.2, 5.7, 4.5, 3.6, 3, 2.7, 2.4, 2.1, 2.1, 2.1, 1.8, 1.8, 1.8, 1.5, 1.5, 1.5, 1.3, 1.3, 1.3, 1.1, 1.1, 1.1, 0.9, 0.9, 0.9, 0.8, 0.8, 0.8, 0.8, 0.8, 0.8, 0.7, 0.7, 0.7, 0.7, 0.7, 0.7, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6],
  51: [17.8, 10.8, 7.2, 5.7, 4.5, 3.6, 3, 2.7, 2.4, 2.1, 2.1, 2.1, 1.8, 1.8, 1.8, 1.5, 1.5, 1.5, 1.3, 1.3, 1.3, 1.1, 1.1, 1.1, 0.9, 0.9, 0.9, 0.8, 0.8, 0.8, 0.8, 0.8, 0.8, 0.7, 0.7, 0.7, 0.7, 0.7, 0.7, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6],
  52: [17.7, 10.7, 7.2, 5.7, 4.5, 3.6, 3, 2.7, 2.4, 2.1, 2.1, 2.1, 1.8, 1.8, 1.8, 1.5, 1.5, 1.5, 1.3, 1.3, 1.3, 1.1, 1.1, 1.1, 0.9, 0.9, 0.9, 0.8, 0.8, 0.8, 0.7, 0.7, 0.7, 0.7, 0.7, 0.7, 0.7, 0.7, 0.7, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 0.5],
  53: [17.7, 10.7, 7.1, 5.6, 4.5, 3.6, 3, 2.7, 2.4, 2.1, 2.1, 2.1, 1.8, 1.8, 1.8, 1.5, 1.5, 1.5, 1.3, 1.3, 1.3, 1.1, 1.1, 1.1, 0.9, 0.9, 0.9, 0.8, 0.8, 0.8, 0.7, 0.7, 0.7, 0.7, 0.7, 0.7, 0.7, 0.7, 0.7, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 0.5, 0.5, 0.5, 0.5, 0.5],
  54: [17.5, 10.6, 7.1, 5.6, 4.4, 3.5, 3, 2.7, 2.4, 2.1, 2.1, 2.1, 1.8, 1.8, 1.8, 1.5, 1.5, 1.5, 1.3, 1.3, 1.3, 1.1, 1.1, 1.1, 0.9, 0.9, 0.9, 0.8, 0.8, 0.8, 0.7, 0.7, 0.7, 0.7, 0.7, 0.7, 0.7, 0.7, 0.7, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5],
  55: [17.5, 10.6, 7.1, 5.6, 4.4, 3.5, 2.9, 2.6, 2.4, 2.1, 2.1, 2.1, 1.7, 1.7, 1.7, 1.5, 1.5, 1.5, 1.3, 1.3, 1.3, 1.1, 1.1, 1.1, 0.9, 0.9, 0.9, 0.8, 0.8, 0.8, 0.7, 0.7, 0.7, 0.7, 0.7, 0.7, 0.7, 0.7, 0.7, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5],
  56: [17.3, 10.5, 7, 5.6, 4.4, 3.5, 2.9, 2.6, 2.3, 2.1, 2.1, 2.1, 1.7, 1.7, 1.7, 1.5, 1.5, 1.5, 1.3, 1.3, 1.3, 1.1, 1.1, 1.1, 0.9, 0.9, 0.9, 0.8, 0.8, 0.8, 0.7, 0.7, 0.7, 0.7, 0.7, 0.7, 0.7, 0.7, 0.7, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5],
  57: [17.2, 10.5, 7, 5.5, 4.4, 3.5, 2.9, 2.6, 2.3, 2, 2, 2, 1.7, 1.7, 1.7, 1.5, 1.5, 1.5, 1.3, 1.3, 1.3, 1.1, 1.1, 1.1, 0.9, 0.9, 0.9, 0.8, 0.8, 0.8, 0.7, 0.7, 0.7, 0.7, 0.7, 0.7, 0.7, 0.7, 0.7, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5],
  58: [17.2, 10.4, 7, 5.5, 4.3, 3.5, 2.9, 2.6, 2.3, 2, 2, 2, 1.7, 1.7, 1.7, 1.5, 1.5, 1.5, 1.2, 1.2, 1.2, 1.1, 1.1, 1.1, 0.9, 0.9, 0.9, 0.8, 0.8, 0.8, 0.7, 0.7, 0.7, 0.7, 0.7, 0.7, 0.7, 0.7, 0.7, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5],
  59: [16.8, 10.4, 6.9, 5.5, 4.3, 3.5, 2.9, 2.6, 2.3, 2, 2, 2, 1.7, 1.7, 1.7, 1.5, 1.5, 1.5, 1.2, 1.2, 1.2, 1.1, 1.1, 1.1, 0.9, 0.9, 0.9, 0.8, 0.8, 0.8, 0.7, 0.7, 0.7, 0.7, 0.7, 0.7, 0.7, 0.7, 0.7, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5],
  60: [16.8, 10.3, 6.9, 5.5, 4.3, 3.4, 2.9, 2.6, 2.3, 2, 2, 2, 1.7, 1.7, 1.7, 1.5, 1.5, 1.5, 1.2, 1.2, 1.2, 1, 1, 1, 0.9, 0.9, 0.9, 0.8, 0.8, 0.8, 0.7, 0.7, 0.7, 0.7, 0.7, 0.7, 0.7, 0.7, 0.7, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5],
};
export function payoutPercents(places) {
  const P = Math.max(0, Math.floor(Number(places) || 0));
  if (!P) return [];
  if (PAYOUT_CHART[P]) return PAYOUT_CHART[P].slice();
  const ten = PAYOUT_CHART[10], w = ten.slice(0, 9);
  for (let i = 9; i < P; i++) { const g = Math.floor((i - 9) / 3); w.push(ten[9] * Math.pow(0.85, Math.min(g, 6)) * Math.pow(0.95, Math.max(0, g - 6))); }
  const sum = w.reduce((s, v) => s + v, 0);
  const pct = w.map((v) => Math.round(v / sum * 1000) / 10);
  pct[0] = Math.round((pct[0] + 100 - pct.reduce((s, v) => s + v, 0)) * 10) / 10;
  return pct;
}

// Peso amounts per place, each rounded down to the unit (₱100 by default); the leftover goes to first place.
export function payoutAmounts(pool, places, unit = 100) {
  const P = Math.max(0, Math.floor(Number(places) || 0));
  const total = Math.max(0, Math.floor(Number(pool) || 0));
  if (!P || !total) return Array(P).fill(0);
  const u = Math.max(1, Math.floor(Number(unit) || 1));
  const amounts = payoutPercents(P).map((p) => Math.floor(total * p / 100 / u) * u);
  amounts[0] += total - amounts.reduce((s, v) => s + v, 0);
  return amounts;
}

// Raise every place to at least its floor; the money needed comes from what the places above their floor get
// on top of it, in proportion. Rounded down to the unit, the rest to 1st place. The total stays the same.
export function keepFloors(amounts, floors, unit = 100) {
  const total = amounts.reduce((a, v) => a + v, 0);
  const need = amounts.reduce((a, v, i) => a + Math.max(0, floors[i] - v), 0);
  if (!need) return amounts.slice();
  const surplus = amounts.reduce((a, v, i) => a + Math.max(0, v - floors[i]), 0);
  const k = surplus > need ? 1 - need / surplus : 0, u = Math.max(1, Math.floor(Number(unit) || 1));
  const out = amounts.map((v, i) => (v > floors[i] ? floors[i] + Math.floor((v - floors[i]) * k / u) * u : floors[i]));
  out[0] += total - out.reduce((a, v) => a + v, 0);
  return out;
}

// Players who bust in the same hand share the places they cover: each gets the average, the best of them any leftover peso.
export function tieShares(amounts, from, to) {
  const list = [];
  for (let p = from; p <= to; p++) list.push(Number(amounts[p - 1]) || 0);
  const total = list.reduce((s, v) => s + v, 0), k = list.length;
  if (!k) return [];
  const each = Math.floor(total / k), out = Array(k).fill(each);
  out[0] += total - each * k;
  return out;
}

/* ---------------- Prize pool ---------------- */
// What players put in for prizes, minus the Staff / Service fee (0–10%) and the Tournament Leaderboard share (0–3%),
// is the net prize pool. mode normal: that net; guaranteed: at least the guarantee (the difference is overlay);
// manual: a fixed pool whatever comes in.
export function prizePool(prize = {}, contributions = 0) {
  const c = Math.max(0, Math.floor(Number(contributions) || 0));
  const service = Math.floor(c * (Number(prize.servicePct) || 0) / 100);
  const leaderboard = Math.floor(c * (Number(prize.leaderboardPct) || 0) / 100);
  const net = c - service - leaderboard;
  const mode = prize.mode || 'normal';
  let pool = net;
  if (mode === 'guaranteed') pool = Math.max(net, Math.floor(Number(prize.guarantee) || 0));
  if (mode === 'manual') pool = Math.max(0, Math.floor(Number(prize.manual) || 0));
  return { pool, contributions: c, service, leaderboard, net, overlay: pool - net };
}

// Non-cash prizes (prize.tickets): kind 'ticket' = a tournament ticket (a numbered ticket is issued when the place is paid;
// tourney_id = the tournament it is for), kind 'item' = a gadget or any other prize (name + value, no ticket is issued).
// Settings saved before 'kind' existed: a named prize that is no ticket / tournament (e.g. iPad) is an item.
export const prizeKind = (t) => (t && (t.kind === 'item' || t.kind === 'ticket') ? t.kind : t && t.tourney_id ? 'ticket' : t && t.note && !/ticket|tournament|event|entry|seat|gtd/i.test(t.note) ? 'item' : 'ticket');
// The prize of one place as text: '₱2,000 + Christmas Gift Tournament Ticket'; only the name when there is no cash.
export const prizeText = (amount, note) => (note ? (amount ? peso(amount) + ' + ' : '') + note : peso(amount));
// Non-cash prizes come off the pool first; the rest is split as cash. One place can get several (they add up).
// Per place: value = all of them, ticket = the tickets only, prizes = the list.
export function ticketPrizes(prize, places) {
  const out = Array(Math.max(0, places)).fill(null);
  for (const t of (prize && prize.tickets) || []) for (let p = t.from; p <= t.to && p <= places; p++) {
    const kind = prizeKind(t), one = { kind, value: t.value, note: t.note || (kind === 'item' ? 'Prize ' : 'Ticket ') + peso(t.value), tourney_id: kind === 'ticket' && t.tourney_id ? t.tourney_id : null };
    const o = out[p - 1] || (out[p - 1] = { value: 0, ticket: 0, note: '', prizes: [] });
    o.value += one.value; if (kind === 'ticket') o.ticket += one.value; o.prizes.push(one); o.note = o.prizes.map((x) => x.note).join(' + ');
  }
  return out;
}

/* ---------------- Blind clock ---------------- */
export const itemMs = (l) => Math.max(1, Math.round((Number(l && l.minutes) || 0) * 60000));
// Level numbers count levels only, breaks are "Break 1", "Break 2".
export function itemLabel(levels, idx) {
  let lv = 0, br = 0;
  for (let i = 0; i <= idx && i < levels.length; i++) if (levels[i].type === 'break') br++; else lv++;
  const it = levels[idx];
  return !it ? '' : it.type === 'break' ? `Break ${br}` : `Level ${lv}`;
}
// Clock label: 'Starts in' during the countdown before Level 1.
export const clockLabel = (levels, at) => (at && at.pre ? 'Starts in' : itemLabel(levels, at ? at.idx : 0));
export const blindsText = (l) => !l ? '' : l.type === 'break' ? 'BREAK' : `${fmt(l.sb)} / ${fmt(l.bb)}${Number(l.ante) ? ' / ' + fmt(l.ante) : ''}`;

// Where the clock is at `now`. A running clock moves on through the levels by itself, so the TV keeps going
// even when nobody has the director page open.
export function clockAt(levels, clock, now) {
  const L = Array.isArray(levels) ? levels : [];
  const c = clock || {};
  let idx = Math.min(Math.max(0, Math.floor(Number(c.idx) || 0)), Math.max(0, L.length - 1));
  if (!L.length) return { idx: 0, remaining: 0, running: false, started: !!c.startedAt, ended: false };
  let remaining, running = !!c.running, ended = false;
  // Countdown before Level 1 (pre: true): remaining is the countdown; Level 1 then runs in full by itself.
  if (running && Number.isFinite(c.preUntil) && now < c.preUntil) return { idx: 0, remaining: c.preUntil - now, running: true, started: true, ended: false, pre: true };
  if (!running && Number(c.preLeft) > 0) return { idx: 0, remaining: Number(c.preLeft), running: false, started: true, ended: false, pre: true };
  if (running && Number.isFinite(c.endsAt)) {
    remaining = c.endsAt - now;
    // Auto-pause one minute before late registration closes, until someone confirms every Re-Entry / Add-on is done.
    const H = holdPending(c);
    if (H >= idx && H < L.length) {
      let toEnd = remaining;
      for (let i = idx + 1; i <= H; i++) toEnd += itemMs(L[i]);
      if (toEnd <= HOLD_MS) return { idx: H, remaining: Math.min(HOLD_MS, itemMs(L[H])), running: false, started: true, ended: false, hold: true };
    }
    while (remaining <= 0 && idx < L.length - 1) { idx++; remaining += itemMs(L[idx]); }
    if (remaining <= 0) { remaining = 0; running = false; ended = true; }
  } else {
    remaining = Number.isFinite(c.remaining) ? Math.max(0, c.remaining) : itemMs(L[idx]);
    running = false;
  }
  return { idx, remaining, running, started: !!c.startedAt, ended };
}

// Late-registration hold: the clock stops by itself HOLD_MS before the end of item holdIdx (the late-registration item),
// and the director confirms that every Re-Entry / Add-on is done before it runs on. The backend puts holdIdx on the
// clock when it loads it; holdOk = the item already confirmed.
export const HOLD_MS = 60000;
export const holdPending = (c) => (c && Number.isInteger(c.holdIdx) && c.holdIdx >= 0 && c.holdOk !== c.holdIdx ? c.holdIdx : -1);
// Director buttons. Returns the new stored clock.
export function clockAction(levels, clock, action, now, arg) {
  const L = Array.isArray(levels) ? levels : [];
  const at = clockAt(L, clock, now), last = Math.max(0, L.length - 1);
  const c0 = clock || {}, H = holdPending(c0);
  const hk = { holdIdx: Number.isInteger(c0.holdIdx) ? c0.holdIdx : -1, holdOk: Number.isInteger(c0.holdOk) ? c0.holdOk : null };
  const keep = (idx, remaining, running) => ({
    idx, running, startedAt: (clock && clock.startedAt) || (running ? now || 1 : null),
    remaining: running ? null : remaining, endsAt: running ? now + remaining : null,
    // Running on inside the last minute (Resume after the hold, or the director set the time there): confirmed.
    ...hk, ...(running && H >= 0 && idx === H && remaining <= HOLD_MS ? { holdOk: H } : {}),
  });
  const dur = (i) => (L[i] ? itemMs(L[i]) : 0);
  // Countdown before Level 1 (e.g. 5 minutes): only before the clock has started.
  const pre = (left, running) => ({ ...hk, idx: 0, running, startedAt: (clock && clock.startedAt) || now || 1, remaining: running ? null : dur(0), endsAt: running ? now + left + dur(0) : null, preUntil: running ? now + left : null, preLeft: running ? null : left });
  if (action === 'countdown') {
    if (at.started && !at.pre) throw new Error('The clock has already started.');
    const m = Math.round(Number(arg) * 60) * 1000;
    if (!(m >= 10000 && m <= 120 * 60000)) throw new Error('Countdown: type the minutes (e.g. 5).');
    return pre(m, true);
  }
  if (at.pre) {
    if (action === 'start') return pre(at.remaining, true);
    if (action === 'pause') return pre(at.remaining, false);
    if (action === 'add') return pre(Math.max(1000, at.remaining + Math.round(Number(arg) || 0) * 1000), at.running);
    if (action === 'set') return pre(Math.max(1000, Math.round(Number(arg) || 0) * 1000), at.running);
    if (action === 'next' || action === 'reset') return keep(0, dur(0), at.running); // skip the countdown: Level 1 now
  }
  switch (action) {
    case 'start': return keep(at.idx, at.remaining > 0 ? at.remaining : dur(at.idx), true);
    case 'pause': return keep(at.idx, at.remaining, false);
    case 'next': { const i = Math.min(at.idx + 1, last); return keep(i, dur(i), at.running); }
    case 'prev': { const i = Math.max(at.idx - 1, 0); return keep(i, dur(i), at.running); }
    case 'goto': { const i = Math.min(Math.max(0, Math.floor(Number(arg) || 0)), last); return keep(i, dur(i), at.running); }
    case 'reset': return keep(at.idx, dur(at.idx), at.running);
    case 'add': return keep(at.idx, Math.max(1000, at.remaining + Math.round(Number(arg) || 0) * 1000), at.running);
    case 'set': return keep(at.idx, Math.max(1000, Math.round(Number(arg) || 0) * 1000), at.running);
    // Hand-for-hand: the clock stays stopped and every finished hand takes time off (2 minutes by default);
    // when the level runs out it moves on to the next one.
    case 'hand': {
      let i = at.idx, rem = at.remaining - Math.max(1, Math.round(Number(arg) || 120)) * 1000;
      while (rem <= 0 && i < last) { i++; rem += dur(i); }
      return keep(i, Math.max(rem, 1000), false);
    }
    case 'restart': return { idx: 0, running: false, startedAt: null, remaining: dur(0), endsAt: null, holdIdx: hk.holdIdx, holdOk: null };
    default: throw new Error('Unknown clock action');
  }
}

// Time until the next break starts (0 during a break, null when no break is left).
export function nextBreakIn(levels, at) {
  if (!levels[at.idx] || levels[at.idx].type === 'break') return levels[at.idx] ? 0 : null;
  let t = at.remaining + (at.pre ? itemMs(levels[0]) : 0);
  for (let i = at.idx + 1; i < levels.length; i++) { if (levels[i].type === 'break') return t; t += itemMs(levels[i]); }
  return null;
}

// Late registration closes at the END of item lateRegIdx (-1 = closes when the clock starts).
export function regOpen(levels, cfg, at) {
  if (cfg.regClosed) return false;
  if (!at.started || at.pre) return true;
  const L = Number.isInteger(cfg.lateRegIdx) ? cfg.lateRegIdx : -1;
  if (L < 0) return false;
  if (at.idx < L) return true;
  return at.idx === L && at.remaining > 0 && !at.ended;
}

/* ---------------- Schedule: start time and registration window ---------------- */
// Times are Manila time (UTC+8). startTime is 'HH:MM' (24 h) or '' when not set.
export const manilaDay = (ms) => new Date(ms + 8 * 3600e3).toISOString().slice(0, 10);
export const manilaHM = (ms) => new Date(ms + 8 * 3600e3).toISOString().slice(11, 16);
// '14:00', '2:00 PM', '2pm', '1400' or an Excel time (0.5833…) → '14:00'. Throws when it is not a time.
export function parseTime(v) {
  if (v == null || String(v).trim() === '') return '';
  const n = Number(v);
  if (typeof v === 'number' || (/^0?\.\d+$/.test(String(v).trim()) && n < 1)) { const m = Math.round((n % 1) * 1440); return `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; }
  const t = String(v).trim().toLowerCase().replace(/\s+/g, '');
  const m = t.match(/^(\d{1,2})(?::?(\d{2}))?(?::\d{2})?(am|pm)?$/);
  if (!m) throw new Error(`Start time "${v}": write it like 14:00 or 2:00 PM.`);
  let h = Number(m[1]); const mi = Number(m[2] || 0);
  if (m[3]) { if (h < 1 || h > 12) throw new Error(`Start time "${v}": the hour must be 1–12 with AM / PM.`); h = (h % 12) + (m[3] === 'pm' ? 12 : 0); }
  if (h > 23 || mi > 59) throw new Error(`Start time "${v}" is not a time of day.`);
  return `${String(h).padStart(2, '0')}:${String(mi).padStart(2, '0')}`;
}
// Planned start and planned end of late registration (epoch ms), from the day, the start time and the structure.
export function schedule(cfg, day) {
  if (!cfg.startTime || !/^\d{4}-\d{2}-\d{2}$/.test(day || '')) return null;
  const [y, mo, d] = day.split('-').map(Number), [h, mi] = cfg.startTime.split(':').map(Number);
  const start = Date.UTC(y, mo - 1, d, h, mi) - 8 * 3600e3;
  let regEnd = start;
  const L = Number.isInteger(cfg.lateRegIdx) ? cfg.lateRegIdx : -1;
  for (let i = 0; i <= L && i < cfg.levels.length; i++) regEnd += itemMs(cfg.levels[i]);
  return { start, regEnd };
}
// Before the clock is started, buy-ins only on the tournament day and not after the planned end of late registration,
// so the Cage cannot sell into yesterday's (or tomorrow's) tournament by mistake. Returns why it is closed, or ''.
export function regBlock(cfg, day, at, nowMs) {
  if (at.started) return '';
  const today = manilaDay(nowMs);
  if (day && day < today) return `This tournament was on ${day} and was never started. Cancel it, or change its day in Settings.`;
  if (day && day > today) return `This tournament is on ${day}. Registration opens on that day.`;
  const sc = schedule(cfg, day);
  if (sc && nowMs > sc.regEnd) return `Registration was planned to close at ${manilaHM(sc.regEnd)} and the clock was never started. Start the clock or change the start time in Settings.`;
  return '';
}
/* ---------------- Entry numbers: Jonie, Jonie (2nd Entry), Jonie (3rd Entry) ---------------- */
// Each entry of the same player (member, or guest by name) counted in buy-in order; cancelled entries do not count.
export function entryNumbers(entries) {
  const seen = new Map(), out = new Map();
  for (const e of entries.slice().sort((a, b) => a.id - b.id)) {
    if (e.status === 'void') continue;
    const k = e.member_id ? 'm' + e.member_id : e.member_no ? 'n' + e.member_no : 'g' + String(e.name || '').trim().toLowerCase();
    const n = (seen.get(k) || 0) + 1; seen.set(k, n); out.set(e.id, n);
  }
  return out;
}
// Re-Buys / Re-Entries and Add-ons per player (all their entries in this tournament), a Double counting as 2 — like the
// ticks on the paper sheet. Returns entry id → { rb, ao } for every entry of that player.
// A Double Re-Buy / Double Add-on counts as 2 in every count shown (summary, players, reports).
export const units = (x) => (/^Double\b/.test((x && x.note) || '') ? 2 : 1);
export function extrasByEntry(tx, entries) {
  const key = (e) => (e.member_id ? 'm' + e.member_id : e.member_no ? 'n' + e.member_no : 'g' + String(e.name || '').trim().toLowerCase());
  const keyOf = new Map((entries || []).map((e) => [e.id, key(e)])), per = new Map();
  for (const x of tx || []) {
    if (x.voided || (x.kind !== 'rebuy' && x.kind !== 'addon')) continue;
    const k = keyOf.get(x.entry_id) || 'e' + x.entry_id, o = per.get(k) || { rb: 0, ao: 0 }, n = /^Double\b/.test(x.note || '') ? 2 : 1;
    if (x.kind === 'rebuy') o.rb += n; else o.ao += n;
    per.set(k, o);
  }
  const out = new Map();
  for (const [id, k] of keyOf) if (per.has(k)) out.set(id, per.get(k));
  return out;
}
// 'Re-Buy ×2 · Add-on ×2' (empty when none).
export const extrasText = (o, label = 'Re-Buy') => [o && o.rb ? `${label} ×${o.rb}` : '', o && o.ao ? `Add-on ×${o.ao}` : ''].filter(Boolean).join(' · ');
export const entryTag = (n) => (n > 1 ? ` (${ordinal(n)} Entry)` : '');
/* ---------------- Add-on: only at the break when late registration ends ---------------- */
// The first break at or after the late-registration item (Late reg to Level 9 → Break 1 right after it).
// No late registration set → the first break.
export function addonBreak(cfg) {
  const L = cfg.levels || [], from = Number.isInteger(cfg.lateRegIdx) && cfg.lateRegIdx >= 0 ? cfg.lateRegIdx : 0;
  for (let i = from; i < L.length; i++) if (L[i].type === 'break') return i;
  return -1;
}
// '' when an add-on can be sold now, else why not.
export function addonClosed(cfg, at) {
  if (!cfg.addon.enabled) return 'Add-on is off for this tournament.';
  const i = addonBreak(cfg);
  if (i < 0) return 'Add-on needs a break after late registration in the structure.';
  const where = `${itemLabel(cfg.levels, i)}${i > 0 ? ` (after ${itemLabel(cfg.levels, i - 1)})` : ''}`;
  if (!at.started || at.idx < i) return `Add-on is only during ${where}.`;
  if (at.idx > i) return `Add-on is over: it was during ${where}.`;
  return '';
}
// The last player standing (owner, 23 Dec 2026): one player left, nobody waiting, registration closed and somebody already
// placed → that player is the Champion and the tournament can be finished. Else null.
export function championOf(entries, cfg, at, status) {
  if (status === 'finished' || status === 'cancelled') return null;
  const left = entries.filter((e) => e.status === 'active' || e.status === 'waiting');
  if (left.length !== 1 || !entries.some((e) => e.status === 'busted') || !at.started || regOpen(cfg.levels, cfg, at)) return null;
  return left[0];
}
export function lateRegLeft(levels, cfg, at) {
  if (!regOpen(levels, cfg, at)) return 0;
  const L = cfg.lateRegIdx;
  if (!at.started) { let t = 0; for (let i = 0; i <= L && i < levels.length; i++) t += itemMs(levels[i]); return L < 0 ? null : t; }
  if (at.pre && L < 0) return at.remaining;
  let t = at.remaining + (at.pre ? itemMs(levels[0]) : 0);
  for (let i = at.idx + 1; i <= L && i < levels.length; i++) t += itemMs(levels[i]);
  return t;
}

/* ---------------- Tables and seats ---------------- */
// tables: [{ name, seats, open }] in breaking order (the LAST open table breaks first).
// players: [{ id, table, seat }] — active players only.
export function seatMap(tables, players) {
  const m = new Map(tables.map((t) => [t.name, new Map()]));
  for (const p of players) if (m.has(p.table) && p.seat) m.get(p.table).set(p.seat, p);
  return m;
}
// Seats fill in this order at every table (seat 2 last, 10 only on a 10-seat table).
export const SEAT_ORDER = [5, 7, 3, 9, 1, 4, 6, 8, 2, 10];
const seatRank = (s) => { const i = SEAT_ORDER.indexOf(s); return i < 0 ? 100 + s : i; };
const freeSeats = (t, taken) => { const out = []; for (let s = 1; s <= t.seats; s++) if (!taken.has(s)) out.push(s); return out.sort((a, b) => seatRank(a) - seatRank(b)); };
const pick = (list, rand) => list[Math.min(list.length - 1, Math.floor(rand() * list.length))];

// A new player: a random free seat at one of the open tables with the fewest players.
// Tables fill in their listed order: a player goes to the table in play with the fewest players; the next table in the
// list only starts when every table in play is full (the floor then balances). No free seat at all → null (waiting list).
export function assignSeat(tables, players, rand = Math.random, except = []) {
  const map = seatMap(tables, players);
  const cand = tables.filter((t) => t.open && !except.includes(t.name) && freeSeats(t, map.get(t.name)).length);
  if (!cand.length) return null;
  const inPlay = cand.filter((t) => map.get(t.name).size);
  let t;
  if (inPlay.length) { const min = Math.min(...inPlay.map((x) => map.get(x.name).size)); t = pick(inPlay.filter((x) => map.get(x.name).size === min), rand); }
  else t = cand[0];
  return { table: t.name, seat: freeSeats(t, map.get(t.name))[0] };
}
// Balance / split: the player who is big blind next and the players to their left (seat numbers going up, round the table).
export function nextFromBB(tablePlayers, bbSeat, count) {
  const list = tablePlayers.slice().sort((a, b) => a.seat - b.seat), i = list.findIndex((p) => p.seat === bbSeat);
  if (i < 0) return [];
  return [...list.slice(i), ...list.slice(0, i)].slice(0, Math.max(1, count));
}

export const tableCounts = (tables, players) => { const map = seatMap(tables, players); return tables.filter((t) => t.open).map((t) => ({ name: t.name, seats: t.seats, n: map.get(t.name).size })); };

// What the floor should do next, most important first: final table, break a table, or balance.
export function floorAdvice(tables, players, opt = {}) {
  const open = tableCounts(tables, players), n = players.length, out = [];
  if (open.length < 2) return out;
  const finalSize = Math.max(2, Math.floor(Number(opt.finalSize) || 9));
  const threshold = Math.max(2, Math.floor(Number(opt.threshold) || 2));
  const finalT = open.find((t) => t.name === opt.finalTable) || open[0];
  // While registration is open more players can still come: only balance, never break or combine tables.
  if (!opt.regOpen && n <= Math.min(finalSize, finalT.seats)) { out.push({ kind: 'final', table: finalT.name, players: n }); return out; }
  const empty = open.filter((t) => !t.n);
  if (!opt.regOpen && empty.length) { out.push({ kind: 'close', table: empty[empty.length - 1].name }); return out; }
  // Combine: the last table in play breaks when its players fit at the others. While registration is open keep one seat
  // free for the next buy-in (2 × 9 seats: 4 / 4 = 8 players → back to T5), so a new player does not reopen it at once.
  const playing = open.filter((t) => t.n), brk = playing[playing.length - 1];
  if (playing.length >= 2) {
    const room = playing.filter((t) => t.name !== brk.name).reduce((s, t) => s + t.seats, 0);
    if (n <= room - (opt.regOpen ? 1 : 0)) { out.push({ kind: 'break', table: brk.name, players: brk.n, into: playing.filter((t) => t.name !== brk.name).map((t) => t.name), left: n }); return out; }
  }
  const map = seatMap(tables, players);
  // Balance only the tables in play: an empty open table is just waiting for the next new table.
  const inPlay = open.filter((t) => t.n);
  if (inPlay.length < 2) return out;
  const max = inPlay.reduce((a, t) => (t.n > a.n ? t : a)), min = inPlay.reduce((a, t) => (t.n < a.n ? t : a));
  if (max.n - min.n >= threshold) {
    const t = tables.find((x) => x.name === min.name);
    // Move half the difference at once: 9 / 1 (the 10th buy-in started a new table) → 4 players → 5 / 5.
    const count = Math.max(1, Math.floor((max.n - min.n) / 2)), seats = freeSeats(t, map.get(t.name)).slice(0, count);
    out.push({ kind: 'balance', from: max.name, to: min.name, seat: seats[0], seats, count: seats.length, diff: max.n - min.n, after: [max.n - seats.length, min.n + seats.length] });
  }
  return out;
}

// Break a table: each of its players to a random free seat at the open table with the fewest players.
export function breakPlan(tables, players, name, rand = Math.random) {
  const movers = players.filter((p) => p.table === name).map((p) => ({ ...p })).sort(() => rand() - 0.5);
  let rest = players.filter((p) => p.table !== name).map((p) => ({ ...p }));
  const moves = [];
  for (const m of movers) {
    const s = assignSeat(tables, rest, rand, [name]);
    if (!s) throw new Error('Not enough free seats to break ' + name);
    moves.push({ id: m.id, from: { table: m.table, seat: m.seat }, table: s.table, seat: s.seat });
    rest.push({ ...m, table: s.table, seat: s.seat });
  }
  return moves;
}

// Final table: everyone draws a new seat at one table.
export function finalPlan(tables, players, name, rand = Math.random) {
  const t = tables.find((x) => x.name === name);
  if (!t) throw new Error('No table ' + name);
  if (players.length > t.seats) throw new Error(`${players.length} players do not fit at ${name}`);
  const seats = Array.from({ length: t.seats }, (_, i) => i + 1).sort(() => rand() - 0.5);
  return players.map((p, i) => ({ id: p.id, from: { table: p.table, seat: p.seat }, table: name, seat: seats[i] }));
}

/* ---------------- Series points ---------------- */
// formula: round(mult × √entries ÷ √place, 1 decimal); table: fixed points by place. itmOnly: only paid places score.
export function pointsFor(rule, entries, place, paid) {
  if (!rule || !place || place < 1) return 0;
  if (rule.itmOnly && paid && place > paid) return 0;
  if (rule.type === 'table') return Number((rule.table || [])[place - 1]) || 0;
  const mult = Number(rule.mult) || 10;
  return Math.round(mult * Math.sqrt(Math.max(1, entries)) / Math.sqrt(place) * 10) / 10;
}

/* ---------------- Defaults and checks ---------------- */
const LV = (sb, bb, ante, minutes = 15) => ({ type: 'level', sb, bb, ante, minutes });
const BR = (minutes) => ({ type: 'break', sb: 0, bb: 0, ante: 0, minutes });
export const DEFAULT_LEVELS = [
  LV(100, 100, 100), LV(100, 200, 200), LV(200, 300, 300), LV(200, 400, 400), LV(300, 500, 500), LV(300, 600, 600), LV(400, 800, 800), LV(500, 1000, 1000), BR(15),
  LV(600, 1200, 1200), LV(800, 1600, 1600), LV(1000, 2000, 2000), LV(1200, 2400, 2400), LV(1500, 3000, 3000), LV(2000, 4000, 4000), LV(2500, 5000, 5000), LV(3000, 6000, 6000), BR(10),
  LV(4000, 8000, 8000), LV(5000, 10000, 10000), LV(6000, 12000, 12000), LV(8000, 16000, 16000), LV(10000, 20000, 20000), LV(15000, 30000, 30000), LV(20000, 40000, 40000), LV(25000, 50000, 50000), LV(30000, 60000, 60000), LV(40000, 80000, 80000), LV(50000, 100000, 100000),
];

export function defaultConfig() {
  return {
    subtitle: '', startTime: '', minPlayers: 0,
    buyin: { contrib: 0, fee: 0, stack: 20000 },
    rebuy: { enabled: true, label: 'Re-Entry', contrib: 0, fee: 0, stack: 20000, max: 0, whileActive: false, sameSeat: false, mode: 'reentry', double: false, promoPct: 0, promoLabel: '' },
    addon: { enabled: false, contrib: 0, fee: 0, stack: 0, max: 1, double: false },
    lateRegIdx: 8, regClosed: false, anteMode: 'bb', preMinutes: 0,
    prize: { mode: 'normal', guarantee: 0, manual: 0, unit: 100, servicePct: 0, leaderboardPct: 0, tickets: [], gtdTable: [] },
    regFee: { pagcorPct: 25, cdcPct: 5 },
    bounty: { amount: 0 },
    itm: { template: 'p10', places: 0, min: 1 },
    payoutOverride: null,
    levels: DEFAULT_LEVELS.map((l) => ({ ...l })),
    // Fill order T5 → T3 → T2 → T1 (T5 is the main / final table; T1 breaks first). 4 × 9 = 36 seats, then the waiting list.
    tables: ['T5', 'T3', 'T2', 'T1'].map((name) => ({ name, seats: 9, open: true })),
    balance: { threshold: 2, finalSize: 9, finalTable: '' },
    display: { footer: '' },
    announcement: '', h4h: false, h4hMinutes: 2,
  };
}

// Saved structure templates: pick one under "New tournament" (Copy the settings of → Templates).
const L20 = (sb, bb) => LV(sb, bb, bb, 20), L15 = (sb, bb) => LV(sb, bb, bb, 15), BRK = (minutes, chipRace) => ({ ...BR(minutes), ...(chipRace ? { chipRace } : {}) });
export const STRUCTURE_TEMPLATES = [
  { id: 'gadgets', name: 'Gadgets Tournaments', config: () => ({
    ...defaultConfig(),
    buyin: { contrib: 1000, fee: 200, stack: 15000 },
    rebuy: { enabled: true, label: 'Re-Entry', contrib: 1000, fee: 0, stack: 15000, max: 0, whileActive: false, sameSeat: false, mode: 'reentry', double: false, promoPct: 0, promoLabel: '' },
    // Add-on ₱600 → 15,000 · Double Add-on ₱1,000 → 30,000, only during Break 2 (the last buy-in time).
    addon: { enabled: true, contrib: 600, fee: 0, stack: 15000, max: 1, double: true, doubleContrib: 1000, doubleFee: 0 },
    anteMode: 'bb',
    itm: { template: 'p7', places: 0, min: 1 },
    // Staff / Service fee 5%; guarantee broken → places past the guaranteed table (by ITM 7%) paid first, at least 1.25 buy-ins (₱1,500).
    prize: { ...defaultConfig().prize, servicePct: 5, addMin: 1500 },
    levels: [
      L20(100, 100), L20(100, 200), L20(200, 300), L20(200, 400), L20(300, 500), L20(300, 600), BRK(10),
      L20(400, 800), L20(500, 1000), L20(600, 1200), BRK(10, '100'),
      L20(1000, 1500), L20(1000, 2000), L20(1500, 3000), L20(2000, 4000), L20(3000, 6000), L20(4000, 8000), BRK(10, '500'),
      L15(5000, 10000), L15(6000, 12000), L15(8000, 16000), L15(10000, 20000), L15(20000, 40000), L15(30000, 60000), L15(40000, 80000), L15(50000, 100000), BRK(10, '1,000 / 5,000'),
      L15(100000, 200000), L15(200000, 400000), L15(300000, 600000), L15(500000, 1000000),
    ],
    lateRegIdx: 10, // late registration / Re-Entry / Add-on until the end of Break 2
  }) },
  // SuperSunday ₱100,000 GTD (champion ₱50,000): Sundays 13:00. 800+200 → 20,000; Re-Entry 800+200 → 20,000;
  // Add-on ₱600 → 20,000 · Double Add-on ₱1,000 → 40,000, all into the prize pool. Late reg + add-on until the end of Break 2.
  // Tickets (₱1,000) from the cash-game points promotion pay a Buy-in, Re-Entry or Add-on.
  { id: 'supersunday', name: 'SuperSunday 100K GTD', config: () => ({
    ...defaultConfig(),
    subtitle: '₱100,000 Guaranteed · Champion ₱50,000', startTime: '13:00',
    buyin: { contrib: 800, fee: 200, stack: 20000 },
    rebuy: { enabled: true, label: 'Re-Entry', contrib: 800, fee: 200, stack: 20000, max: 0, whileActive: false, sameSeat: false, mode: 'reentry', double: false, promoPct: 0, promoLabel: '' },
    addon: { enabled: true, contrib: 600, fee: 0, stack: 20000, max: 1, double: true, doubleContrib: 1000, doubleFee: 0 },
    anteMode: 'bb',
    itm: { template: 'p12', places: 0, min: 1 },
    // Guaranteed table: 1st ₱50,000, 2nd–10th share ₱50,000 in the shape of the 10-place chart. Guarantee broken →
    // ITM 12% decides the places; added places at least 1.25 buy-ins (₱1,250 → ₱1,300).
    prize: { ...defaultConfig().prize, mode: 'guaranteed', guarantee: 100000, servicePct: 5, addMin: 1300,
      gtdTable: [50000, 12800, 8600, 6800, 5300, 4300, 3600, 3200, 2900, 2500].map((amount) => ({ amount, note: '' })) },
    levels: [
      L20(100, 100), L20(100, 200), L20(200, 300), L20(200, 400), L20(300, 500), L20(300, 600), BRK(10),
      L20(400, 800), L20(500, 1000), L20(600, 1200), L20(800, 1600), L20(1000, 2000), BRK(10, '100'),
      L20(1500, 3000), L20(2000, 4000), L20(2500, 5000), L20(3000, 6000), L20(4000, 8000), L20(5000, 10000), BRK(10, '500'),
      L15(6000, 12000), L15(8000, 16000), L15(10000, 20000), L15(15000, 30000), BRK(10, '1,000'),
      L15(20000, 40000), L15(30000, 60000), L15(40000, 80000), L15(50000, 100000), L15(60000, 120000), L15(80000, 160000), L15(100000, 200000), L15(150000, 300000), BRK(10, '5,000'),
      L15(200000, 400000), L15(300000, 600000), L15(400000, 800000), L15(500000, 1000000), L15(1000000, 2000000),
    ],
    lateRegIdx: 12, // late registration / Re-Entry / Add-on until the end of Break 2 (13:00 start → 17:00)
  }) },
];
export const templateConfig = (id) => { const t = STRUCTURE_TEMPLATES.find((x) => x.id === id); return t ? cleanConfig(t.config()) : null; };

const int = (v, min = 0, max = 1e12) => Math.min(max, Math.max(min, Math.floor(Number(v) || 0)));
const txt = (v, max = 120) => (typeof v === 'string' || typeof v === 'number' ? String(v).trim().slice(0, max) : '');
const pct = (v, max, what) => { const n = Math.round((Number(v) || 0) * 10) / 10; if (n < 0 || n > max) throw new Error(`${what} must be 0–${max}%.`); return n; };
const money = (o = {}, d = {}) => ({ contrib: int(o.contrib ?? d.contrib), fee: int(o.fee ?? d.fee), stack: int(o.stack ?? d.stack) });

// Blinds and antes are whole steps of 100 (the smallest chip in play), never negative.
export const BLIND_STEP = 100;
// Cleans a config from the page. Throws a readable Error when something cannot be saved.
export function cleanConfig(input) {
  const d = defaultConfig(), c = input && typeof input === 'object' ? input : {};
  const src = (Array.isArray(c.levels) ? c.levels : d.levels).slice(0, 80);
  const anteMode = ['bb', 'off', 'manual'].includes(c.anteMode) ? c.anteMode : 'manual';
  const levelNo = (i) => src.slice(0, i + 1).filter((x) => !(x && x.type === 'break')).length;
  const levels = src.map((l, i) => {
    const type = l && l.type === 'break' ? 'break' : 'level';
    const minutes = Math.round(Math.min(600, Math.max(0.5, Number(l && l.minutes) || 0)) * 10) / 10;
    const chipRace = txt(l && l.chipRace, 40);
    if (type === 'level') for (const k of ['sb', 'bb', 'ante']) {
      const v = Number(l[k]) || 0, what = { sb: 'SB', bb: 'BB', ante: 'BB ante' }[k], n = levelNo(i);
      if (v < 0) throw new Error(`Level ${n}: ${what} cannot be negative.`);
      if (v % BLIND_STEP) throw new Error(`Level ${n}: ${what} ${v} — blinds and ante go in steps of ${BLIND_STEP} (e.g. ${Math.max(BLIND_STEP, Math.round(v / BLIND_STEP) * BLIND_STEP)}).`);
    }
    // BB ante: 'bb' = always the same as the BB, 'off' = no ante, 'manual' = as typed.
    const out = type === 'break' ? { type, sb: 0, bb: 0, ante: 0, minutes } : { type, sb: int(l.sb), bb: int(l.bb), ante: anteMode === 'bb' ? int(l.bb) : anteMode === 'off' ? 0 : int(l.ante), minutes };
    if (chipRace) out.chipRace = chipRace;
    return out;
  });
  if (!levels.length) throw new Error('The blind structure needs at least one level.');
  const names = new Set();
  const tables = (Array.isArray(c.tables) ? c.tables : d.tables).slice(0, 40).map((t) => {
    const name = txt(t && t.name, 12);
    if (!name) throw new Error('Every table needs a name.');
    if (names.has(name.toLowerCase())) throw new Error('Two tables are called ' + name + '.');
    names.add(name.toLowerCase());
    return { name, seats: int(t.seats || 9, 2, 10), open: t.open !== false };
  });
  if (!tables.length) throw new Error('Add at least one table.');
  const r = c.rebuy || {}, a = c.addon || {}, p = c.prize || {}, i = c.itm || {}, b = c.balance || {};
  const lateRegIdx = Number.isInteger(c.lateRegIdx) ? Math.min(Math.max(-1, c.lateRegIdx), levels.length - 1) : d.lateRegIdx;
  let override = null;
  if (Array.isArray(c.payoutOverride) && c.payoutOverride.length) override = c.payoutOverride.slice(0, 300).map((x) => ({ amount: int(x && x.amount), note: txt(x && x.note, 60) }));
  const out = {
    subtitle: txt(c.subtitle, 120),
    test: !!c.test, // practice tournament: no cage records, not in results / leaderboards
    startTime: (() => { try { return parseTime(c.startTime); } catch { return ''; } })(),
    minPlayers: int(c.minPlayers, 0, 500),
    buyin: money(c.buyin, d.buyin),
    // mode 'reentry': a busted player buys a new entry (new seat, fee every time). mode 'rebuy': the same entry comes back
    // (same seat if free). double: Double Re-Buy = 2 × amount + one fee, 2 × chips.
    rebuy: { enabled: r.enabled !== false && !!(r.enabled ?? true), label: (() => { const l = txt(r.label, 20), def = r.mode === 'rebuy' ? 'Re-Buy' : 'Re-Entry'; return !l || ['Re-Buy', 'Re-Entry', 'Rebuy', 'Re-entry', 'Re-buy'].includes(l) && l !== def && (r.mode === 'rebuy' || l !== 'Rebuy') ? def : l; })(), ...money(r, d.rebuy), max: int(r.max, 0, 99), whileActive: !!r.whileActive, sameSeat: !!r.sameSeat, mode: r.mode === 'rebuy' ? 'rebuy' : 'reentry', double: !!r.double, promoPct: int(r.promoPct, 0, 100), promoLabel: txt(r.promoLabel, 40), doubleFee: r.doubleFee == null || r.doubleFee === '' ? int(r.fee ?? d.rebuy.fee) : int(r.doubleFee) },
    // doubleFee: the registration fee taken once on a Double (Double Add-on 300 + 50 + 300 = ₱650 with no fee on a single add-on).
    addon: { enabled: !!a.enabled, ...money(a, d.addon), max: int(a.max ?? 1, 1, 9), double: !!a.double, doubleContrib: int(a.doubleContrib) || null /* blank / 0 = 2 × Add-on */, doubleFee: a.doubleFee == null || a.doubleFee === '' ? int(a.fee ?? d.addon.fee) : int(a.doubleFee) },
    lateRegIdx, regClosed: !!c.regClosed,
    prize: { mode: ['normal', 'guaranteed', 'manual'].includes(p.mode) ? p.mode : 'normal', guarantee: int(p.guarantee), manual: int(p.manual), unit: [1, 10, 50, 100, 500, 1000].includes(Number(p.unit)) ? Number(p.unit) : 100,
      servicePct: pct(p.servicePct, 10, 'Staff / Service fee'), leaderboardPct: pct(p.leaderboardPct, 3, 'Leaderboard'),
      addMin: int(p.addMin),
      gtdTable: (Array.isArray(p.gtdTable) ? p.gtdTable : []).slice(0, 300).map((r) => ({ amount: int(r && r.amount), note: txt(r && r.note, 60) })),
      tickets: (Array.isArray(p.tickets) ? p.tickets : []).slice(0, 20).map((t) => ({ kind: prizeKind(t), tourney_id: prizeKind(t) === 'ticket' ? int(t && t.tourney_id) || null : null, from: int(t && t.from, 1, 500) || 1, to: Math.max(int(t && t.from, 1, 500) || 1, int(t && t.to, 1, 500)), value: int(t && t.value), note: txt(t && t.note, 90) })).filter((t) => t.value > 0) },
    regFee: { pagcorPct: 25, cdcPct: 5 }, // fixed: PAGCOR 25% and CDC 5% of the registration fees
    // Bounty: a fixed amount in every buy-in / rebuy, outside the prize pool; whoever knocks the player out collects it.
    bounty: { amount: int((c.bounty || {}).amount) },
    itm: { template: ITM_TEMPLATES.some((t) => t.id === i.template) ? i.template : 'p10', places: int(i.places, 0, 500), min: int(i.min ?? 1, 1, 50) },
    payoutOverride: override, payoutOverrideBy: override && c.payoutOverrideBy ? { name: txt(c.payoutOverrideBy.name, 40), at: int(c.payoutOverrideBy.at) } : null,
    levels, tables, anteMode, preMinutes: Math.round(Math.min(120, Math.max(0, Number(c.preMinutes) || 0)) * 10) / 10,
    balance: { threshold: int(b.threshold ?? 2, 2, 5), finalSize: int(b.finalSize ?? 9, 2, 10), finalTable: txt(b.finalTable, 12) },
    display: { footer: txt(c.display && c.display.footer, 140) },
    announcement: txt(c.announcement, 200), h4h: !!c.h4h,
    h4hMinutes: Math.min(10, Math.max(0.5, Math.round((Number(c.h4hMinutes) || 2) * 2) / 2)),
  };
  const chk = gtdCheck(out);
  if (chk && chk.errors.length) throw new Error('Guaranteed payouts: ' + chk.errors.join(' '));
  return out;
}

// The guaranteed payout table typed by hand (paid while the prize pool is at the guarantee) and the checks on it.
// Errors stop the save; warnings are shown. Cash + ticket prizes in the table must add up to the guarantee.
export function gtdCheck(cfg) {
  const p = cfg.prize || {}, rows = p.gtdTable || [];
  if (p.mode !== 'guaranteed' || !rows.length) return null;
  const errors = [], warnings = [], ok = [];
  const tk = ticketPrizes(p, rows.length), tickets = tk.reduce((a, t) => a + (t ? t.value : 0), 0);
  const cash = rows.reduce((a, r) => a + r.amount, 0), total = cash + tickets, gtd = p.guarantee;
  if (!gtd) errors.push('Type the guarantee amount first.');
  else if (total !== gtd) errors.push(`The places add up to ${peso(total)}${tickets ? ` (cash ${peso(cash)} + non-cash prizes ${peso(tickets)})` : ''}, not the guarantee ${peso(gtd)} — ${total > gtd ? 'over by ' + peso(total - gtd) : 'short by ' + peso(gtd - total)}.`);
  else ok.push(`Adds up to the guarantee ${peso(gtd)}${tickets ? ` (cash ${peso(cash)} + non-cash prizes ${peso(tickets)})` : ''}.`);
  if (rows.some((r) => !r.amount && !(tk[rows.indexOf(r)]))) errors.push('A place has no amount: remove empty places.');
  const up = rows.findIndex((r, i) => i && r.amount + (tk[i] ? tk[i].value : 0) > rows[i - 1].amount + (tk[i - 1] ? tk[i - 1].value : 0));
  if (up > 0) warnings.push(`${ordinal(up + 1)} place gets more than ${ordinal(up)}.`); else if (rows.length > 1) ok.push('Each place gets less than or the same as the place above.');
  const price = (cfg.buyin || {}).contrib + (cfg.buyin || {}).fee + ((cfg.bounty || {}).amount || 0), last = rows[rows.length - 1].amount + (tk[rows.length - 1] ? tk[rows.length - 1].value : 0);
  if (price && last < price) warnings.push(`The last paid place (${peso(last)}) is less than one buy-in (${peso(price)}).`); else if (price) ok.push(`Last paid place ${peso(last)} = ${(last / price).toFixed(1)} buy-ins.`);
  const first = (rows[0].amount + (tk[0] ? tk[0].value : 0)) / (gtd || 1) * 100;
  if (first > 50) warnings.push(`1st place is ${first.toFixed(0)}% of the guarantee (usually 20–50%).`); else if (first < 15 && rows.length > 1) warnings.push(`1st place is only ${first.toFixed(0)}% of the guarantee (usually 20–50%).`); else ok.push(`1st place is ${first.toFixed(0)}% of the guarantee.`);
  // Entries needed to reach the guarantee, and the places the ITM template would pay for that field.
  const per = (cfg.buyin || {}).contrib * (1 - ((p.servicePct || 0) + (p.leaderboardPct || 0)) / 100);
  if (per > 0) {
    const need = Math.ceil(gtd / per), tplPlaces = paidPlaces(need, cfg.itm);
    if (tplPlaces !== rows.length) warnings.push(`The guarantee is reached at about ${need} entries; the ITM template would pay ${tplPlaces} place${tplPlaces === 1 ? '' : 's'} there, this table pays ${rows.length}.`);
    else ok.push(`Reached at about ${need} entries; the ITM template also pays ${tplPlaces} place${tplPlaces === 1 ? '' : 's'} there.`);
  }
  const unit = p.unit || 1;
  if (rows.some((r) => r.amount % unit)) warnings.push(`Some amounts are not multiples of ${peso(unit)}.`);
  return { errors, warnings, ok, cash, tickets, total };
}

// Fills the guaranteed table from the ITM template for the field size that reaches the guarantee.
export function gtdFromTemplate(cfg) {
  const p = cfg.prize, per = cfg.buyin.contrib * (1 - ((p.servicePct || 0) + (p.leaderboardPct || 0)) / 100);
  const need = per > 0 ? Math.ceil(p.guarantee / per) : 0;
  const list = payoutList({ ...cfg, payoutOverride: null, prize: { ...p, gtdTable: [] } }, need, p.guarantee, true);
  return list.rows.map((r) => ({ amount: r.amount, note: '' }));
}

// The payout list shown everywhere: the director's own list when set, otherwise the ITM template.
// noAuto: internal, skips the automatic guaranteed split (used while building it).
export function payoutList(cfg, entries, pool, noAuto = false) {
  if (Array.isArray(cfg.payoutOverride) && cfg.payoutOverride.length) return { places: cfg.payoutOverride.length, rows: cfg.payoutOverride.map((r) => ({ ...r })), manual: true, tickets: 0, cash: cfg.payoutOverride.reduce((a, r) => a + r.amount, 0) };
  let g = cfg.prize || {};
  if (g.mode === 'guaranteed' && Array.isArray(g.gtdTable) && g.gtdTable.length && pool <= g.guarantee) {
    const tg = ticketPrizes(g, g.gtdTable.length), tt = tg.reduce((a, t) => a + (t ? t.value : 0), 0);
    return { places: g.gtdTable.length, rows: g.gtdTable.map((r, i) => ({ amount: r.amount, note: [r.note, tg[i] ? tg[i].note : ''].filter(Boolean).join(' + '), ticket: tg[i] ? tg[i].ticket : 0, prizes: tg[i] ? tg[i].prizes : [] })), manual: false, gtd: true, tickets: tt, cash: g.gtdTable.reduce((a, r) => a + r.amount, 0) };
  }
  let places = paidPlaces(entries, cfg.itm);
  // Guarantee broken (more money than guaranteed): split by the ITM template, but no place gets less than in the
  // guaranteed split and every new paid place gets at least the guaranteed minimum cash. The guaranteed split is the
  // table typed by hand, or else the ITM template's split of the guarantee at the field size that reaches it.
  let gt = g.mode === 'guaranteed' && pool > g.guarantee && g.guarantee > 0 ? (Array.isArray(g.gtdTable) && g.gtdTable.length ? g.gtdTable : null) : null;
  if (!gt && !noAuto && g.mode === 'guaranteed' && pool > g.guarantee && g.guarantee > 0 && cfg.buyin && cfg.buyin.contrib > 0) {
    const auto = gtdFromTemplate(cfg);
    if (auto.length && auto[0].amount > 0) gt = auto;
  }
  const broken = !!gt;
  if (broken) g = { ...g, gtdTable: gt };
  // The entries decide how many places are paid (ITM %, never fewer than the guaranteed table). Places beyond the
  // guaranteed table (e.g. 7th, 8th) are paid first, each at least addMin (higher places scaled up by the ITM %);
  // the rest is split by the ITM %.
  if (broken) places = Math.max(places, g.gtdTable.length);
  let tk = ticketPrizes(cfg.prize, places);
  let tickets = tk.reduce((a, t) => a + (t ? t.value : 0), 0);
  const cash = Math.max(0, pool - tickets);
  let amounts = payoutAmounts(cash, places, cfg.prize && cfg.prize.unit);
  if (broken) {
    const G = g.gtdTable.length, unit = Math.max(1, (cfg.prize && cfg.prize.unit) || 1);
    const minCash = g.addMin || g.gtdTable[G - 1].amount;
    const floorsFor = (n) => { const pc = payoutPercents(n); return Array.from({ length: n }, (_, i) => (i < G ? g.gtdTable[i].amount : g.addMin && pc[n - 1] ? Math.ceil(minCash * pc[i] / pc[n - 1] / unit) * unit : minCash)); };
    while (places > G && floorsFor(places).reduce((a, v) => a + v, 0) > cash) places--;
    if (places !== amounts.length) { tk = ticketPrizes(cfg.prize, places); amounts = payoutAmounts(cash, places, cfg.prize && cfg.prize.unit); }
    amounts = keepFloors(amounts, floorsFor(places), cfg.prize && cfg.prize.unit);
  }
  const pct = payoutPercents(places);
  return { places, rows: amounts.map((amount, i) => ({ amount, pct: broken ? Math.round(amount / Math.max(1, cash) * 1000) / 10 : pct[i], note: tk[i] ? tk[i].note : '', ticket: tk[i] ? tk[i].ticket : 0, prizes: tk[i] ? tk[i].prizes : [] })), manual: false, tickets, cash, brokenGtd: !!broken };
}

// Blind structure from a spreadsheet: Level, SB, BB, Ante, Duration, Type (header optional).
export function parseLevels(text) {
  const rows = String(text || '').split(/\r?\n/).map((l) => l.split(/[,\t;]/).map((x) => x.trim())).filter((r) => r.some(Boolean));
  if (rows.length && !/\d/.test(rows[0].slice(1, 4).join(''))) rows.shift();
  const out = rows.map((r, i) => {
    const type = /break/i.test(r[5] || '') || /break/i.test(r[0] || '') ? 'break' : 'level';
    const minutes = Number(r[4]);
    if (!(minutes > 0)) throw new Error(`Row ${i + 1}: duration (minutes) is missing.`);
    if (type === 'break') return { type, sb: 0, bb: 0, ante: 0, minutes };
    const [sb, bb, ante] = [r[1], r[2], r[3]].map((v) => Number(String(v || '0').replace(/,/g, '')));
    if (!(bb > 0) || !(sb >= 0)) throw new Error(`Row ${i + 1}: SB / BB are not numbers.`);
    return { type, sb, bb, ante: ante || 0, minutes };
  });
  if (!out.length) throw new Error('No rows found.');
  return out;
}

/* ---------------- Floor alerts ---------------- */
// What the floor needs to know now. Each alert has a stable id so a phone pops it up only once.
// d: { cfg, status, remaining, paid, advice, events, started } · at: clockAt(...)
export function floorAlerts(d, at) {
  const out = [], L = d.cfg.levels, it = L[at.idx], nx = L[at.idx + 1];
  if (d.status === 'finished' || d.status === 'cancelled') return out;
  // The planned start time has come and nobody pressed Start (the clock never starts by itself).
  const sc = d.status === 'setup' && d.now && !at.started ? schedule(d.cfg, d.day) : null;
  if (sc && d.now >= sc.start) {
    const n = d.remaining, min = d.cfg.minPlayers || 0;
    out.push(n < min
      ? { id: `start:${d.day}:${n}`, kind: 'start', level: 'act', title: `Start time ${manilaHM(sc.start)} · only ${n} of ${min} players`, text: `Not enough players to start. Wait for more, or the manager cancels and refunds everyone (Settings → Cancel).` }
      : { id: `start:${d.day}`, kind: 'start', level: 'act', title: `Start time ${manilaHM(sc.start)} · ${n} players`, text: 'Press Start on the Clock to begin the tournament.' });
  }
  for (const a of d.advice || []) {
    if (a.kind === 'balance') out.push((a.count || 1) > 1
      ? { id: `bal:${a.from}>${a.to}:${d.remaining}`, kind: 'balance', level: 'act', title: `Split ${a.from} → ${a.to} · ${a.after[0]} / ${a.after[1]}`, text: `After this hand on ${a.from}: tap the player who is big blind next — they and the next ${a.count - 1} players to their left (${a.count} in all) move to ${a.to}. More buy-ins coming at the same time? Wait, and split once they are seated.`, data: a }
      : { id: `bal:${a.from}>${a.to}:${d.remaining}`, kind: 'balance', level: 'act', title: `Move a player ${a.from} → ${a.to}`, text: `${a.from} has ${a.diff} more players than ${a.to}. Move the player who is big blind next to ${a.to} seat ${a.seat}.`, data: a });
    // Combining tables (a table breaking, the final table): the Floor decides who moves where, so no pop-up for these.
    if (a.kind === 'break' && d.cfg.balance && d.cfg.balance.combinePrompts) out.push({ id: `brk:${a.table}:${d.remaining}`, kind: 'break', level: 'act', title: `${a.left} players left · combine ${a.table} into ${(a.into || []).join(' / ')}`, text: `The ${a.players} players on ${a.table} move to the free seats at ${(a.into || []).join(' / ')}. Draw their new seats and close ${a.table}.`, data: a });
    if (a.kind === 'final' && d.cfg.balance && d.cfg.balance.combinePrompts) out.push({ id: `fin:${a.table}`, kind: 'final', level: 'act', title: `Final table · ${a.players} players`, text: `Everyone draws a new seat at ${a.table}.`, data: a });
    if (a.kind === 'close') out.push({ id: `close:${a.table}:${d.remaining}`, kind: 'close', level: 'info', title: `${a.table} is empty`, text: `Close ${a.table}.`, data: a });
  }
  if (at.started && it && it.type === 'break' && it.chipRace) out.push({ id: `cr:${at.idx}`, kind: 'chiprace', level: 'act', title: `Chip race now: ${it.chipRace}`, text: `Colour up / race off the ${it.chipRace} chips at every table during this break.` });
  else if (at.started && nx && nx.chipRace && at.remaining <= 5 * 60000) out.push({ id: `crs:${at.idx + 1}`, kind: 'chiprace', level: 'info', title: `Chip race at the next break: ${nx.chipRace}`, text: `Prepare the higher chips for the ${nx.chipRace} race.` });
  if (at.started && d.cfg.addon.enabled && at.idx === addonBreak(d.cfg)) out.push({ id: `addon:${at.idx}`, kind: 'addon', level: 'info', title: 'Add-on break', text: 'Add-on is open only during this break. Players who want it go to the Cage with their member card.' });
  if (at.hold) out.push({ id: `hold:${at.idx}:${d.day || ''}`, kind: 'hold', level: 'act', title: 'Clock paused · last minute of late registration', text: 'Are all Re-Entries / Add-ons done? When everything is entered, press Resume. Registration closes when this minute runs out.' });
  if (regOpen(L, d.cfg, at) && at.started) {
    const left = lateRegLeft(L, d.cfg, at);
    if (left != null && left <= 5 * 60000) out.push({ id: `reg:${d.cfg.lateRegIdx}`, kind: 'reg', level: 'info', title: 'Late registration closes soon', text: `Registration closes in ${mmss(left)}. Announce the last call.` });
  }
  const paid = d.paid, n = d.remaining;
  if (!regOpen(L, d.cfg, at) && paid && n === paid + 1) out.push({ id: `bubble:${n}`, kind: 'bubble', level: 'act', title: 'Bubble!', text: d.cfg.h4h ? 'Hand-for-hand is on.' : `${n} players left, ${paid} paid. Start hand-for-hand.` });
  if (!regOpen(L, d.cfg, at) && paid && n === paid && n > 1) out.push({ id: `itm:${n}`, kind: 'itm', level: 'info', title: 'In the money!', text: d.cfg.h4h ? 'Every player left is paid. Turn hand-for-hand off.' : 'Every player left is paid.' });
  for (const e of (d.events || []).slice(0, 15)) {
    if (e.kind === 'seat') out.push({ id: `seat:${e.id}`, kind: 'seat', level: 'seat', title: /waiting list/.test(e.detail) ? 'From the waiting list' : 'New player', text: e.detail, at: e.at });
    if (e.kind === 'wait') out.push({ id: `wait:${e.id}`, kind: 'seat', level: 'seat', title: 'Waiting list', text: e.detail, at: e.at });
  }
  return out;
}

/* ---------------- Tournament report ---------------- */
// From the staff view (config, entries, tx, summary): who bought in and how, promos, tickets, rebuys, add-ons, and ITM.
export function buildReport(view) {
  const live = view.tx.filter((x) => !x.voided), ents = new Map(view.entries.map((e) => [e.id, e]));
  const money = live.filter((x) => x.kind !== 'payout');
  const sum = (l, k) => l.reduce((a, x) => a + (Number(x[k]) || 0), 0);
  const group = (k) => { const l = money.filter((x) => x.kind === k); return { count: l.length, collected: sum(l, 'amount'), list: sum(l, 'list_price'), contrib: sum(l, 'contrib') }; };
  const players = new Set(view.entries.filter((e) => e.status !== 'void').map((e) => (e.member_id ? 'm' + e.member_id : 'g' + e.name.toLowerCase())));
  const row = (x) => { const e = ents.get(x.entry_id) || {}; return { id: x.id, at: x.at, kind: x.kind, name: e.name || '', nick: e.nick || '', member_no: e.member_no || '', method: x.method, list_price: x.list_price, amount: x.amount, discount: x.discount, ticket_value: x.ticket_value, promo: x.promo, note: x.note, approved_by: x.approved_by, actor: x.actor }; };
  const promos = money.filter((x) => x.promo).map(row);
  const tickets = money.filter((x) => x.method === 'ticket').map(row);
  const byMethod = {};
  for (const x of money) { const m = byMethod[x.method] || (byMethod[x.method] = { count: 0, amount: 0 }); m.count++; m.amount += x.amount; }
  const payouts = live.filter((x) => x.kind === 'payout');
  const paidPlaces = view.summary.payouts.places;
  const itm = view.entries.filter((e) => e.status !== 'void' && e.place && (e.place <= paidPlaces || e.prize || e.due)).sort((a, b) => a.place - b.place).map((e) => {
    const p = payouts.find((x) => x.entry_id === e.id);
    return { place: e.place, place_to: e.place_to, name: e.name, nick: e.nick, member_no: e.member_no, nationality: e.nationality, due: e.due, note: e.due_note, paid: p ? p.amount : 0, paid_at: p ? p.at : null, method: p ? p.method : '', card: p ? !!p.card_uid : false, approved_by: p ? p.approved_by : '', deal: p && p.note ? p.note : '' };
  });
  return {
    tournament: view.tourney, finished: view.tourney.status === 'finished',
    players: players.size, entries: view.summary.entries,
    buyin: group('buyin'), rebuy: group('rebuy'), addon: group('addon'),
    feeWaived: { count: promos.filter((x) => x.promo === 'feewaived').length, amount: sum(promos.filter((x) => x.promo === 'feewaived'), 'discount') },
    special: { count: promos.filter((x) => x.promo === 'special').length, amount: sum(promos.filter((x) => x.promo === 'special'), 'discount') },
    dress: { count: promos.filter((x) => x.promo === 'dress').length, offPool: promos.filter((x) => x.promo === 'dress').reduce((a, x) => a + (x.list_price - x.amount), 0) },
    tickets: { count: tickets.length, value: sum(tickets, 'ticket_value') },
    byMethod, promos, ticketList: tickets,
    collected: sum(money, 'amount'), // a ticket record's amount = cash / chips paid with it (second half of a Double)
    fees: view.summary.fees, discounts: sum(money, 'discount'),
    service: view.summary.service || 0, leaderboard: view.summary.leaderboard || 0, servicePct: view.config.prize.servicePct || 0, leaderboardPct: view.config.prize.leaderboardPct || 0,
    ticketPrizes: view.summary.payouts.tickets || 0,
    bounty: (() => {
      const amt = view.config.bounty ? view.config.bounty.amount : 0, inn = sum(money, 'bounty'), paid = sum(live.filter((x) => x.kind === 'bounty'), 'amount');
      const won = new Map();
      for (const v of view.entries) if (v.elim_by && v.bounty) { const k = ents.get(v.elim_by); if (!k) continue; const key = k.member_id ? 'm' + k.member_id : 'e' + k.id; const w = won.get(key) || { name: k.name, nick: k.nick, member_no: k.member_no, count: 0, amount: 0, paid: 0 }; w.count++; w.amount += v.bounty; if (v.bounty_paid_at) w.paid += v.bounty; won.set(key, w); }
      return { amount: amt, collected: inn, paid, unpaid: [...won.values()].reduce((a, w) => a + w.amount - w.paid, 0), noEliminator: view.entries.filter((v) => v.status === 'busted' && !v.elim_by && amt).length, winners: [...won.values()].sort((a, b) => b.amount - a.amount) };
    })(),
    regFee: (() => { const r = view.config.regFee || { pagcorPct: 25, cdcPct: 5 }, f = view.summary.fees, pg = Math.round(f * r.pagcorPct / 100), cdc = Math.round(f * r.cdcPct / 100); return { total: f, pagcorPct: r.pagcorPct, cdcPct: r.cdcPct, pagcor: pg, cdc, net: f - pg - cdc }; })(), contributions: view.summary.contributions, pool: view.summary.pool, overlay: view.summary.overlay,
    paidOut: sum(payouts, 'amount'), paidPlaces, itm,
    voided: view.tx.filter((x) => x.voided).length,
  };
}

/* ---------------- Excel template import ---------------- */
// The Excel template (tournament/everest-tournament-template.xlsx) has the sheets Tournament (Field | Value),
// Blind Structure, Ticket Prizes and Tables. Any sheet that is missing keeps the current settings.
export const TEMPLATE_FIELDS = [
  ['Tournament name', 'name', 'text'], ['Day', 'day', 'day'], ['TV subtitle', 'subtitle', 'text'], ['TV footer', 'display.footer', 'text'],
  ['Buy-in', 'buyin.contrib', 'money'], ['Buy-in Registration Fee', 'buyin.fee', 'money'], ['Buy-in chips', 'buyin.stack', 'int'],
  ['Rebuy allowed', 'rebuy.enabled', 'yesno'], ['Re-Entry name', 'rebuy.label', 'text'], ['Re-Entry', 'rebuy.contrib', 'money'], ['Re-Entry Registration Fee', 'rebuy.fee', 'money'], ['Rebuy chips', 'rebuy.stack', 'int'],
  ['Rebuy max per player', 'rebuy.max', 'int'], ['Rebuy while still playing', 'rebuy.whileActive', 'yesno'], ['Rebuy keeps the same seat', 'rebuy.sameSeat', 'yesno'],
  ['Bounty per entry', 'bounty.amount', 'money'],
  ['Add-on allowed', 'addon.enabled', 'yesno'], ['Add-on', 'addon.contrib', 'money'], ['Add-on Registration Fee', 'addon.fee', 'money'], ['Add-on chips', 'addon.stack', 'int'], ['Add-on max per entry', 'addon.max', 'int'],
  ['Late registration until', 'lateRegIdx', 'latereg'],
  ['Prize pool type', 'prize.mode', 'mode'], ['Guaranteed prize pool', 'prize.guarantee', 'money'], ['Fixed prize pool', 'prize.manual', 'money'],
  ['Staff / Service fee %', 'prize.servicePct', 'pct'], ['Tournament Leaderboard %', 'prize.leaderboardPct', 'pct'],
  ['ITM template', 'itm.template', 'itm'], ['Fixed paid places', 'itm.places', 'int'], ['Minimum paid places', 'itm.min', 'int'], ['Round each cash prize to', 'prize.unit', 'money'],
  ['PAGCOR % of reg. fee', 'regFee.pagcorPct', 'pct'], ['CDC % of reg. fee', 'regFee.cdcPct', 'pct'],
  ['Hand-for-hand minutes per hand', 'h4hMinutes', 'pct'],
  ['Balance tables when they differ by', 'balance.threshold', 'int'], ['Final table at (players)', 'balance.finalSize', 'int'], ['Final table name', 'balance.finalTable', 'text'],
];
export const MODE_NAMES = { normal: 'From players', guaranteed: 'Guaranteed', manual: 'Fixed amount' };
const norm = (v) => String(v ?? '').toLowerCase().replace(/[^a-z0-9%]/g, '');
const findSheet = (sheets, ...names) => { const k = Object.keys(sheets).find((n) => names.some((x) => norm(n) === norm(x))); return k ? sheets[k] : null; };
const yes = (v) => /^(y|yes|true|1|on|是|有)$/i.test(String(v).trim());
const numOf = (v) => Number(String(v ?? '').replace(/[₱,\s%]/g, ''));

// Text such as "Level 8", "Break 1", "End of Level 8", "8", "None" → the item index (or -1).
export function lateRegIndex(levels, v) {
  const t = String(v ?? '').trim();
  if (!t || /^(none|no|closed|no late reg.*|-1)$/i.test(t)) return -1;
  const m = /(break|level|lv|l)?\s*(\d+)/i.exec(t);
  if (!m) throw new Error(`Late registration "${t}": write e.g. Level 8, Break 1 or None.`);
  const isBreak = /^b/i.test(m[1] || ''), n = Number(m[2]);
  let c = 0;
  for (let i = 0; i < levels.length; i++) if ((levels[i].type === 'break') === isBreak && ++c === n) return i;
  throw new Error(`Late registration "${t}": there is no ${isBreak ? 'Break' : 'Level'} ${n} in the blind structure.`);
}
export function lateRegText(levels, idx) { return idx < 0 || !levels[idx] ? 'None' : itemLabel(levels, idx); }

// The simple template (3 sheets): Tournament Info, Structure, Prize Pool.
function importSimple(sheets, cfg, out) {
  const info = findSheet(sheets, 'Tournament Info');
  if (info) {
    let n = 0, hdr = -1;
    info.forEach((r, i) => {
      const k = norm(r[0]); let v = r[1] ?? '';
      if (k === 'entry' || k === 'type') { hdr = i; return; }
      if (hdr >= 0 && ['buyin', 'reentry', 'rebuy', 'addon'].includes(k)) return;
      if (String(v).trim() === '') return;
      if (k === 'tournamentname' || k === 'name') { out.name = String(v).trim(); n++; }
      else if (k === 'day' || k === 'date') { const d = String(v).trim(); out.day = /^\d{5}(\.\d+)?$/.test(d) ? new Date(Date.UTC(1899, 11, 30) + Math.floor(+d) * 864e5).toISOString().slice(0, 10) : d.slice(0, 10).replace(/\//g, '-'); if (!/^\d{4}-\d{2}-\d{2}$/.test(out.day)) throw new Error(`Day "${v}": write it as YYYY-MM-DD.`); n++; }
      else if (k.startsWith('lateregistration')) { out.lateRaw = v; n++; }
      else if (k.startsWith('starttime') || k === 'start') { cfg.startTime = parseTime(v); n++; }
      else if (k.startsWith('minimumplayers') || k.startsWith('minplayers')) { cfg.minPlayers = numOf(v) || 0; n++; }
      else if (k.startsWith('rebuytype') || k.startsWith('reentrytype') || k === 'rebuyorreentry') { cfg.rebuy.mode = /buy/i.test(String(v)) ? 'rebuy' : 'reentry'; cfg.rebuy.label = cfg.rebuy.mode === 'rebuy' ? 'Re-Buy' : 'Re-Entry'; n++; }
      else if (k.startsWith('doublerebuy')) { cfg.rebuy.double = /^(y|yes|true|1|on)/i.test(String(v).trim()); n++; }
      else if (k.startsWith('doubleaddonprice') || k.startsWith('doubleaddonamount')) { cfg.addon.doubleContrib = numOf(v) || null; n++; }
      else if (k.startsWith('doubleaddonfee')) { cfg.addon.doubleFee = numOf(v) || 0; n++; }
      else if (k.startsWith('doublerebuyfee')) { cfg.rebuy.doubleFee = numOf(v) || 0; n++; }
      else if (k.startsWith('doubleaddon')) { cfg.addon.double = /^(y|yes|true|1|on)/i.test(String(v).trim()); n++; }
      else if (k.startsWith('itm')) { const nv = numOf(v); if (nv > 0 && nv < 1) v = Math.round(nv * 100) + '%'; const t = ITM_TEMPLATES.find((x) => norm(x.name) === norm(v) || norm(x.id) === norm(v) || (x.pct && new RegExp('^' + x.pct + '(%|\\b)').test(String(v).trim()))); if (!t) throw new Error(`ITM "${v}": use 7%, 8%, 10%, 12% or 15%.`); cfg.itm.template = t.id; n++; }
      else if (k.startsWith('balance')) { cfg.balance.threshold = numOf(v); n++; }
      else if (k.startsWith('handforhand')) { cfg.h4hMinutes = numOf(v); n++; }
    });
    // Entry table: Entry | Pool | Fee | Bounty | Max per player | Chips
    if (hdr >= 0) {
      const H = info[hdr].map(norm), col = (...names) => H.findIndex((h) => names.some((x) => h.startsWith(x)));
      const cP = col('pool', 'buyin'), cF = col('fee', 'regfee', 'registrationfee'), cB = col('bounty'), cM = col('max'), cC = col('chips', 'stack');
      const get = (r, c) => (c >= 0 ? numOf(r[c]) || 0 : 0);
      let buyBounty = null;
      for (const r of info.slice(hdr + 1)) {
        const k = norm(r[0]);
        if (k === 'buyin') { cfg.buyin = { contrib: get(r, cP), fee: get(r, cF), stack: get(r, cC) || cfg.buyin.stack }; buyBounty = get(r, cB); n++; }
        else if (k === 'reentry' || k === 'rebuy') {
          const on = get(r, cC) > 0 || get(r, cP) > 0 || get(r, cF) > 0;
          cfg.rebuy = { ...cfg.rebuy, enabled: on, label: cfg.rebuy.mode === 'rebuy' ? 'Re-Buy' : 'Re-Entry', contrib: get(r, cP), fee: get(r, cF), stack: get(r, cC) || cfg.buyin.stack, max: get(r, cM) };
          if (on && cB >= 0 && String(r[cB] ?? '').trim() !== '' && buyBounty != null && get(r, cB) !== buyBounty) throw new Error('Re-Entry Bounty must be the same as the Buy-in Bounty.');
          n++;
        } else if (k === 'addon') { const on = get(r, cC) > 0; cfg.addon = { ...cfg.addon, enabled: on, contrib: get(r, cP), fee: get(r, cF), stack: get(r, cC), max: get(r, cM) || 1 }; n++; }
      }
      if (buyBounty != null) cfg.bounty = { amount: buyBounty };
    }
    if (n) out.changed.push(`Tournament info: ${n} items`);
  }
  const st = findSheet(sheets, 'Structure');
  if (st) {
    // Columns are found by their header, so BB Ante (or Remove chip) can be left out.
    const H = (st[0] || []).map(norm), at = (names, d) => { const i = H.findIndex((h) => names.some((x) => h.startsWith(x))); return i >= 0 ? i : d; };
    const c = { lv: at(['level'], 0), sb: at(['sb', 'smallblind'], 1), bb: at(['bb', 'bigblind'], 2), ante: at(['bbante', 'ante'], -1), min: at(['minutes', 'min', 'duration'], 4), race: at(['remove', 'chiprace', 'colorup', 'colourup'], -1) };
    if (c.ante === c.bb) c.ante = -1;
    const mins = (v) => parseFloat(String(v ?? '').replace(/[^0-9.]/g, ''));
    const rows = st.slice(1).filter((r) => String(r[c.lv] ?? '').trim() !== '' || String(r[c.min] ?? '').trim() !== '');
    const levels = rows.map((r, i) => {
      const lv = String(r[c.lv] ?? '').trim(), isBreak = /^b/i.test(lv), minutes = mins(r[c.min]);
      if (!(minutes > 0)) throw new Error(`Structure row ${i + 2} (${lv || '?'}): Minutes is missing.`);
      const race = c.race >= 0 ? String(r[c.race] ?? '').trim() : '';
      if (isBreak) return { type: 'break', sb: 0, bb: 0, ante: 0, minutes, ...(race ? { chipRace: race } : {}) };
      const sb = numOf(r[c.sb]), bb = numOf(r[c.bb]);
      if (!(bb > 0) || !(sb >= 0)) throw new Error(`Structure row ${i + 2} (Level ${lv}): SB / BB are not numbers.`);
      return { type: 'level', sb, bb, ante: c.ante >= 0 ? numOf(r[c.ante]) || 0 : 0, minutes };
    });
    if (!levels.length) throw new Error('The Structure sheet is empty.');
    cfg.levels = levels; out.changed.push(`Structure: ${levels.filter((l) => l.type !== 'break').length} levels, ${levels.filter((l) => l.type === 'break').length} breaks`);
  }
  const pp = findSheet(sheets, 'Prize Pool');
  if (pp) {
    // Place | Cash | Prize (non-cash) | Prize value → the guaranteed table; the guarantee is the total of cash + prize values.
    const rows = pp.slice(1).filter((r) => /^\d+$/.test(String(r[0] ?? '').trim()) && (numOf(r[1]) > 0 || numOf(r[3]) > 0));
    if (rows.length) {
      rows.forEach((r, i) => { if (Number(r[0]) !== i + 1) throw new Error(`Prize Pool: places must be 1, 2, 3 … in order (row ${i + 2}).`); if (String(r[2] ?? '').trim() && !(numOf(r[3]) > 0)) throw new Error(`Prize Pool place ${r[0]}: write the value of "${r[2]}".`); });
      cfg.prize.gtdTable = rows.map((r) => ({ amount: numOf(r[1]) || 0, note: '' }));
      cfg.prize.tickets = rows.filter((r) => numOf(r[3]) > 0).map((r) => ({ from: Number(r[0]), to: Number(r[0]), value: numOf(r[3]), note: String(r[2] ?? '').trim() || 'Prize' })).map((t) => ({ ...t, kind: prizeKind(t) }));
      cfg.prize.mode = 'guaranteed';
      cfg.prize.guarantee = rows.reduce((a, r) => a + (numOf(r[1]) || 0) + (numOf(r[3]) || 0), 0);
      out.changed.push(`Prize pool: ${rows.length} places, guaranteed ${peso(cfg.prize.guarantee)}`);
    } else { cfg.prize.gtdTable = []; cfg.prize.tickets = []; if (cfg.prize.mode === 'guaranteed') cfg.prize.mode = 'normal'; out.changed.push('Prize pool: no guarantee (from players, ITM template)'); }
  }
}

// sheets: { name: rows } → { config, name, day, changed: [what was read] }. Throws a readable Error.
export function importWorkbook(sheets, base) {
  const cfg = JSON.parse(JSON.stringify(base || defaultConfig())), out = { name: null, day: null, changed: [] };
  if (findSheet(sheets, 'Tournament Info') || findSheet(sheets, 'Structure') || findSheet(sheets, 'Prize Pool')) {
    importSimple(sheets, cfg, out);
    if (out.lateRaw != null) cfg.lateRegIdx = lateRegIndex(cfg.levels, out.lateRaw);
    delete out.lateRaw;
    if (!out.changed.length) throw new Error('The file has no data. Use the Everest template.');
    cfg.regFee = { pagcorPct: 25, cdcPct: 5 };
    out.config = cleanConfig(cfg);
    return out;
  }
  const blinds = findSheet(sheets, 'Blind Structure', 'Blinds', 'Structure', 'Levels');
  if (blinds) {
    const rows = blinds.filter((r) => r.some((x) => String(x).trim()));
    const head = rows.length && rows[0].map(norm);
    const at = (names, d) => { const i = head ? head.findIndex((h) => names.includes(h)) : -1; return i >= 0 ? i : d; };
    const c = { sb: at(['sb', 'smallblind'], 1), bb: at(['bb', 'bigblind'], 2), ante: at(['ante', 'bbante'], 3), min: at(['minutes', 'min', 'duration'], 4), type: at(['type'], 5), race: at(['chiprace'], 6) };
    const levels = [];
    rows.slice(head && head.some((h) => ['sb', 'bb', 'type', 'minutes', 'duration'].includes(h)) ? 1 : 0).forEach((r, i) => {
      const type = /break/i.test(r[c.type] || '') || /break/i.test(r[0] || '') ? 'break' : 'level', minutes = numOf(r[c.min]);
      if (!(minutes > 0)) throw new Error(`Blind Structure row ${i + 2}: Minutes is missing.`);
      const race = String(r[c.race] ?? '').trim();
      if (type === 'break') { levels.push({ type, sb: 0, bb: 0, ante: 0, minutes, ...(race ? { chipRace: race } : {}) }); return; }
      const sb = numOf(r[c.sb]), bb = numOf(r[c.bb]), ante = numOf(r[c.ante]) || 0;
      if (!(bb > 0) || !(sb >= 0)) throw new Error(`Blind Structure row ${i + 2}: SB / BB are not numbers.`);
      levels.push({ type, sb, bb, ante, minutes, ...(race ? { chipRace: race } : {}) });
    });
    if (!levels.length) throw new Error('The Blind Structure sheet is empty.');
    cfg.levels = levels; out.changed.push(`Blind structure: ${levels.filter((l) => l.type !== 'break').length} levels, ${levels.filter((l) => l.type === 'break').length} breaks`);
  }
  const info = findSheet(sheets, 'Tournament', 'Settings', 'Conditions');
  let lateRaw = null;
  if (info) {
    const byLabel = new Map(TEMPLATE_FIELDS.map((f) => [norm(f[0]), f]));
    // Labels of the first template version still work.
    for (const [a, b] of [['Buy-in prize pool', 'Buy-in'], ['Buy-in reg. fee', 'Buy-in Registration Fee'], ['Rebuy prize pool', 'Re-Entry'], ['Rebuy reg. fee', 'Re-Entry Registration Fee'], ['Add-on prize pool', 'Add-on'], ['Add-on reg. fee', 'Add-on Registration Fee'], ['Rebuy name', 'Re-Entry name']]) byLabel.set(norm(a), byLabel.get(norm(b)));
    let n = 0;
    info.forEach((r, i) => {
      const f = byLabel.get(norm(r[0])); if (!f) return;
      const raw = r[1] ?? '', [, path, type] = f;
      if (String(raw).trim() === '' && type !== 'text') return;
      let v;
      if (type === 'text') v = String(raw).trim();
      else if (type === 'yesno') v = yes(raw);
      else if (type === 'money' || type === 'int' || type === 'pct') { v = numOf(raw); if (!Number.isFinite(v) || v < 0) throw new Error(`Tournament sheet row ${i + 1} (${f[0]}): "${raw}" is not a number.`); }
      else if (type === 'day') { const d = String(raw).trim(); v = /^\d{5}(\.\d+)?$/.test(d) ? new Date(Date.UTC(1899, 11, 30) + Math.floor(+d) * 864e5).toISOString().slice(0, 10) : d; if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new Error(`Day "${raw}": write it as YYYY-MM-DD.`); }
      else if (type === 'mode') { v = Object.keys(MODE_NAMES).find((k) => norm(MODE_NAMES[k]) === norm(raw) || norm(k) === norm(raw)) || (/gtd|guarant/i.test(raw) ? 'guaranteed' : /fix|manual/i.test(raw) ? 'manual' : null); if (!v) throw new Error(`Prize pool type "${raw}": use From players, Guaranteed or Fixed amount.`); }
      else if (type === 'itm') { const t = ITM_TEMPLATES.find((x) => norm(x.name) === norm(raw) || norm(x.id) === norm(raw) || (x.pct && new RegExp('^' + x.pct + '(%|\\b)').test(String(raw).trim()))); v = t ? t.id : /fix|custom/i.test(raw) ? 'custom' : null; if (!v) throw new Error(`ITM template "${raw}": use 7% round up, 10% round up, 12% round up, 15% round down or Fixed number of places.`); }
      else if (type === 'latereg') { lateRaw = raw; n++; return; }
      if (path === 'name') out.name = v; else if (path === 'day') out.day = v;
      else { const ps = path.split('.'); let o = cfg; for (const k of ps.slice(0, -1)) o = o[k] = o[k] || {}; o[ps[ps.length - 1]] = v; }
      n++;
    });
    if (n) out.changed.push(`Tournament conditions: ${n} fields`);
  }
  if (lateRaw != null) cfg.lateRegIdx = lateRegIndex(cfg.levels, lateRaw);
  const tk = findSheet(sheets, 'Ticket Prizes', 'Tickets');
  if (tk) {
    const rows = tk.slice(1).filter((r) => r.slice(0, 4).some((x) => String(x).trim()) && !(Number.isNaN(numOf(r[0])) && !String(r[2] ?? '').trim()));
    cfg.prize.tickets = rows.map((r, i) => {
      const from = numOf(r[0]), to = numOf(r[1]) || from, value = numOf(r[2]);
      if (!(from >= 1) || !(value > 0)) throw new Error(`Ticket Prizes row ${i + 2}: From place and Value are needed.`);
      return { kind: 'ticket', from, to: Math.max(from, to), value, note: String(r[3] ?? '').trim() };
    });
    out.changed.push(`Ticket prizes: ${cfg.prize.tickets.length} row${cfg.prize.tickets.length === 1 ? "" : "s"}`);
  }
  const gp = findSheet(sheets, 'Guaranteed Payouts', 'GTD Payouts');
  if (gp) {
    const rows = gp.slice(1).filter((r) => String(r[1] ?? '').trim() !== '' && !Number.isNaN(numOf(r[1])));
    cfg.prize.gtdTable = rows.map((r) => ({ amount: numOf(r[1]), note: String(r[2] ?? '').trim() }));
    if (rows.length) out.changed.push(`Guaranteed payouts: ${rows.length} places`);
  }
  const tb = findSheet(sheets, 'Tables');
  if (tb) {
    const rows = tb.slice(1).filter((r) => String(r[0] ?? '').trim() && String(r[0]).trim().length <= 12);
    if (rows.length) { cfg.tables = rows.map((r) => ({ name: String(r[0]).trim(), seats: numOf(r[1]) || 9, open: String(r[2] ?? '').trim() === '' ? true : yes(r[2]) })); out.changed.push(`Tables: ${cfg.tables.length}`); }
  }
  if (!out.changed.length) throw new Error('No Tournament / Blind Structure / Guaranteed Payouts / Ticket Prizes / Tables sheet found. Use the Everest template.');
  out.config = cleanConfig(cfg);
  return out;
}

/* ---------------- Formatting ---------------- */
export const fmt = (n) => Math.round(Number(n) || 0).toLocaleString('en-US');
export const peso = (n) => (Number(n) < 0 ? '−' : '') + '₱' + fmt(Math.abs(Number(n) || 0));
export const mmss = (ms) => {
  if (ms == null) return '—';
  const s = Math.max(0, Math.ceil(ms / 1000)), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(x).padStart(2, '0')}` : `${String(m).padStart(2, '0')}:${String(x).padStart(2, '0')}`;
};
export const ordinal = (n) => { const s = ['th', 'st', 'nd', 'rd'], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); };
