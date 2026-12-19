// Waiting-list safety: a player who is sitting at a PPM table (seated or on a break) is never on a waiting list.
// Same player = same member number (EV-000065, 000065, "Nick (000065)" or the entry's member_no);
// when one side has no number, the names (without the number) are compared.
const NUM = /\((?:EV-)?(\d{6})\)\s*$/i, BARE = /^\s*(?:EV-)?(\d{6})\s*$/i;
const numberOf = (name, memberNo) => {
  const n = String(memberNo || '').replace(/^EV-/i, '');
  if (/^\d{6}$/.test(n)) return n;
  const s = String(name || '');
  return (NUM.exec(s) || BARE.exec(s) || [])[1] || null;
};
const baseName = (name) => String(name || '').replace(NUM, '').replace(BARE, '').trim().replace(/\s+/g, ' ').toLowerCase();
const keyOf = (name, memberNo) => ({ no: numberOf(name, memberNo), name: baseName(name) });
export const samePerson = (a, b) => (a.no && b.no ? a.no === b.no : !!a.name && a.name === b.name);

// Everyone sitting at a PPM table now.
export const seatedPlayers = (tables) => (Array.isArray(tables) ? tables : []).flatMap((t) => (t.seats || [])
  .filter((s) => s && s.status !== 'idle' && String(s.memberId || '').trim())
  .map((s) => ({ ...keyOf(s.memberId), label: String(s.memberId).trim(), table: t.name || 'T' + t.id })));

// Take seated players off the waiting lists and clear their call. Changes state; returns the names taken off.
// A player who waits for a different table than the one he sits at stays (table change, e.g. short table → main table).
export function dropSeated(state, seated) {
  if (!state || !seated.length) return [];
  const hit = (p) => p && seated.some((s) => samePerson(keyOf(p.name, p.member_no), s) && (!p.table || p.table === s.table));
  const removed = [];
  if (Array.isArray(state.queue)) state.queue = state.queue.filter((p) => (hit(p) ? (removed.push(p.name), false) : true));
  for (const [g, c] of Object.entries(state.calls || {})) if (hit(c)) { removed.push(c.name); delete state.calls[g]; }
  return [...new Set(removed)];
}
