// A list read from a public indexer is not always whole. The provider answers
// from several servers that do not all agree, and one that is behind, or that
// stumbles, leaves out what the others hold. Shown as it comes, such a reading
// makes an order vanish from the page and come back with the next one.
//
// So an entry already on screen stays through one reading that leaves it out,
// and goes when a second reading in a row leaves it out too.

/**
 * What to show after a new reading.
 *
 * `missed` holds the keys the last reading left out. An entry `shown` before
 * and absent from `reading` is kept once, then dropped. `held` is the keys of
 * what was kept: the caller passes them as `missed` next time, and reads again
 * soon when there are any.
 */
export function steady<T>(
  shown: readonly T[] | undefined,
  reading: readonly T[],
  missed: ReadonlySet<string>,
  keyOf: (entry: T) => string,
): { list: T[]; held: Set<string> } {
  const read = new Set(reading.map(keyOf));
  const kept: T[] = [];
  for (const entry of shown ?? []) {
    const key = keyOf(entry);
    if (read.has(key)) continue;
    if (missed.has(key)) continue; // left out twice in a row: it is gone
    kept.push(entry);
  }
  return { list: [...reading, ...kept], held: new Set(kept.map(keyOf)) };
}
