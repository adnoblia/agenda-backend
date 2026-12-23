/**
 * Un tramo de tiempo semiabierto [inicio, fin) en milisegundos desde epoch. Semiabierto
 * significa que dos tramos que se tocan en un borde no se solapan: una reserva que
 * termina a las 10:00 deja libre las 10:00 para la siguiente.
 */
export interface Interval {
  start: number;
  end: number;
}

/** Ordena, descarta los tramos vacíos y une los tramos que se solapan o se tocan. */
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

/** Lo que queda de `base` después de quitar cada tramo de `cuts`. */
export function subtract(base: readonly Interval[], cuts: readonly Interval[]): Interval[] {
  const pieces = normalize(base);
  const holes = normalize(cuts);
  const result: Interval[] = [];

  let first = 0;
  for (const piece of pieces) {
    // Los huecos que terminan antes de que empiece este trozo ya no importan (ambas listas están ordenadas).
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

/** Verdadero cuando [start, end) cae por completo dentro de un tramo de `normalized` (ordenado y unido). */
export function containsRange(normalized: readonly Interval[], start: number, end: number): boolean {
  return normalized.some((span) => span.start <= start && end <= span.end);
}

/** Verdadero cuando [start, end) comparte algo de tiempo con un tramo de `normalized`. */
export function overlapsAny(normalized: readonly Interval[], start: number, end: number): boolean {
  return normalized.some((span) => span.start < end && start < span.end);
}
