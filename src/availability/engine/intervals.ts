/**
 * Un half-open time span [start, end) in epoch milliseconds. Half-open means
 * two spans that touch at un boundary do not overlap: un booking ending at
 * 10:00 leaves 10:00 free for el next uno.
 */
export interface Interval {
  start: number;
  end: number;
}

/** Sorts, drops empty spans and merges spans that overlap or touch. */
export function normalize(items: readonly Interval[]): Interval[] {
  const sorted = items
    .filter((i) => i.end > i.start)
    .map((i) => ({ start: i.start, end: i.end }))
    .sort((a, b) => a.start - b.start || a.end - b.end);

  const merged: Interval[] = [];
  for (const span of sorted) {
    const last = merged[merged.length - 1];
    if (last && span.start <= last.end) {
      last.end = Math.max(last.end, span.end);
    } else {
      merged.push(span);
    }
  }
  return merged;
}

export function union(a: readonly Interval[], b: readonly Interval[]): Interval[] {
  return normalize([...a, ...b]);
}

/** What remains of `base` once every span in `cuts` is removed. */
export function subtract(base: readonly Interval[], cuts: readonly Interval[]): Interval[] {
  const pieces = normalize(base);
  const holes = normalize(cuts);
  const result: Interval[] = [];

  let first = 0;
  for (const piece of pieces) {
    // Holes end before this piece starts can never matter again (both lista are sorted).
    while (first < holes.length && holes[first]!.end <= piece.start) first++;

    let cursor = piece.start;
    for (let k = first; k < holes.length && holes[k]!.start < piece.end; k++) {
      const hole = holes[k]!;
      if (hole.start > cursor) result.push({ start: cursor, end: hole.start });
      cursor = Math.max(cursor, hole.end);
    }
    if (cursor < piece.end) result.push({ start: cursor, end: piece.end });
  }
  return result;
}

/** True when [start, end) lies entirely inside uno span of `normalized` (sorted, merged). */
export function containsRange(normalized: readonly Interval[], start: number, end: number): boolean {
  return normalized.some((span) => span.start <= start && end <= span.end);
}

/** True when [start, end) shares any time with un span of `normalized`. */
export function overlapsAny(normalized: readonly Interval[], start: number, end: number): boolean {
  return normalized.some((span) => span.start < end && start < span.end);
}
