/**
 * Pure helpers for reordering a list (no Angular, no Supabase), so they are easy to test.
 * The list page uses them for drag and drop and for the "Move up" / "Move down" buttons.
 */

/**
 * A copy of `items` with the item at `from` moved to `to`; everything in between shifts by one.
 * Indexes outside the list are clamped to it. Never changes `items` itself: it may be a signal's
 * value, and a signal only notices a NEW array.
 * (The CDK has moveItemInArray, but it changes the array in place.)
 */
export function moveItem<T>(items: readonly T[], from: number, to: number): T[] {
  const copy = [...items];
  if (copy.length === 0) return copy;
  const last = copy.length - 1;
  const start = Math.min(Math.max(from, 0), last);
  const end = Math.min(Math.max(to, 0), last);
  const [moved] = copy.splice(start, 1);
  copy.splice(end, 0, moved);
  return copy;
}

/**
 * A copy of `items` sorted into `order` (a list of ids), e.g. to go back to the order the server
 * last confirmed. Items whose id isn't in `order` keep their relative order, at the end.
 */
export function inOrder<T>(items: readonly T[], order: readonly string[], idOf: (item: T) => string): T[] {
  const place = new Map(order.map((id, i) => [id, i]));
  const rank = (item: T) => place.get(idOf(item)) ?? order.length;
  // Array.prototype.sort is stable, so equal ranks (the unknown ids) keep their order.
  return [...items].sort((a, b) => rank(a) - rank(b));
}

/** True if both orders have the same ids in the same places. */
export function sameOrder(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, i) => id === b[i]);
}
