import { DateTime } from 'luxon';
import { containsRange, normalize, overlapsAny, subtract, union, type Interval } from './intervals.js';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

export interface SlotRequest {
  /** Zona IANA en la que se leen la cuadrícula y los límites de cada día. */
  zone: string;
  /** Rango solicitado, [from, to) en ms desde epoch. */
  from: number;
  to: number;
  /** El instante actual. Nunca se ofrecen horarios en el pasado. */
  now: number;
  /** Horario de atención expandido (ver expandWorkingHours). */
  opening: Interval[];
  /** Tiempo extra fuera del horario habitual (kind = extra_hours). */
  extraHours: Interval[];
  /** Vacaciones, feriados y bloqueos: tiempo en que el recurso no está disponible. */
  closed: Interval[];
  /** Periodos bloqueados por reservas existentes, márgenes incluidos. */
  busy: Interval[];
  durationMinutes: number;
  bufferBeforeMinutes: number;
  bufferAfterMinutes: number;
  /** Los horarios de inicio se ofrecen cada `granularityMinutes` en el reloj local. */
  granularityMinutes: number;
  minLeadMinutes: number;
  maxAdvanceDays: number;
}

export interface Slot {
  start: number;
  end: number;
}

/**
 * Horarios de inicio reservables para un recurso.
 *
 * libre     = (horario de atención ∪ horas extra) − periodos cerrados
 * un inicio s es reservable cuando
 *   [s − margenAntes, s + duración + margenDespués] cae dentro de `libre`,
 *   y no toca ningún periodo ocupado (márgenes incluidos),
 *   s está en la cuadrícula local, al menos `minLead` en el futuro y dentro de `maxAdvance`.
 */
export function findSlots(request: SlotRequest): Slot[] {
  const free = normalize(subtract(union(request.opening, request.extraHours), request.closed));
  const busy = normalize(request.busy);

  const durationMs = request.durationMinutes * MINUTE;
  const earliest = Math.max(request.from, request.now + request.minLeadMinutes * MINUTE);
  const latest = Math.min(request.to, request.now + request.maxAdvanceDays * DAY);
  const stepMs = request.granularityMinutes * MINUTE;

  const slots: Slot[] = [];
  for (const window of free) {
    if (window.end <= earliest || window.start >= latest) continue;

    let candidate = alignToGrid(Math.max(window.start, earliest), request);
    while (candidate < latest && candidate + durationMs <= window.end) {
      const end = candidate + durationMs;
      // Los márgenes son el tiempo propio de preparación y limpieza del recurso, así que
      // también deben caer dentro de su tiempo libre, y ningún periodo ocupado puede tocarlos.
      const blockedFrom = candidate - request.bufferBeforeMinutes * MINUTE;
      const blockedTo = end + request.bufferAfterMinutes * MINUTE;

      if (containsRange(free, blockedFrom, blockedTo) && !overlapsAny(busy, blockedFrom, blockedTo)) {
        slots.push({ start: candidate, end });
      }
      candidate = alignToGrid(candidate + stepMs, request);
    }
  }
  return slots;
}

/**
 * El primer instante en `ms` o después cuya hora local es múltiplo de la
 * granularidad, con cero segundos. Acotado: un punto de la cuadrícula nunca está a más de
 * `granularity` minutos de cualquier instante (salvo cambios de horario de verano).
 */
function alignToGrid(ms: number, request: SlotRequest): number {
  const granularity = request.granularityMinutes;
  let candidate = Math.ceil(ms / MINUTE) * MINUTE;
  for (let step = 0; step <= granularity; step++) {
    const at = DateTime.fromMillis(candidate, { zone: request.zone });
    if (at.minute % granularity === 0 && at.second === 0) return candidate;
    candidate += MINUTE;
  }
  return candidate;
}
