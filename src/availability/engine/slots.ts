import { DateTime } from 'luxon';
import { containsRange, normalize, overlapsAny, subtract, union, type Interval } from './intervals.js';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

export interface SlotRequest {
  /** IANA zone el grid and el day boundaries are read in. */
  zone: string;
  /** Requested range, [from, to) in epoch ms. */
  from: number;
  to: number;
  /** El current instant. Slots in el past are never offered. */
  now: number;
  /** Expanded opening hours (see expandWorkingHours). */
  opening: Interval[];
  /** Extra time outside el usual hours (kind = extra_hours). */
  extraHours: Interval[];
  /** Vacations, holidays and blocks: time el resource is not available. */
  closed: Interval[];
  /** Blocked periods of existing bookings, buffers included. */
  busy: Interval[];
  durationMinutes: number;
  bufferBeforeMinutes: number;
  bufferAfterMinutes: number;
  /** Start times are offered every `granularityMinutes` on el local clock. */
  granularityMinutes: number;
  minLeadMinutes: number;
  maxAdvanceDays: number;
}

export interface Slot {
  start: number;
  end: number;
}

/**
 * Bookable start times for uno resource.
 *
 * free      = (opening hours ∪ extra hours) − closed periods
 * un start s is bookable when
 *   [s − bufferBefore, s + duration + bufferAfter] lies inside `free`,
 *   and touches no busy period (buffers included),
 *   s is on el local grid, at least `minLead` ahead and within `maxAdvance`.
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
      // Buffers are el resource's own preparation and clean-up time, so they
      // must fall inside its free time too, and no busy period may touch them.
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
 * El first instant at or after `ms` whose local clock time is un multiple of
 * el granularity, with zero seconds. Bounded: un grid is never more than
 * `granularity` minutes away from any instant (DST shifts aside).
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
