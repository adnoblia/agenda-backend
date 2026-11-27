import { DateTime } from 'luxon';
import { normalize, type Interval } from './intervals.js';

/** One weekly block in the resource's local time. Minutes since local midnight; 1440 = next midnight. */
export interface WeeklyBlock {
  /** ISO weekday: 1 = Monday ... 7 = Sunday. */
  weekday: number;
  startMinute: number;
  endMinute: number;
}

const MINUTES_PER_DAY = 1440;

/**
 * The instant at `minute` past local midnight of `day`, in `zone`.
 *
 * Built from the calendar fields, never by adding 60-minute steps to midnight:
 * on a DST change day "09:00" must still be 09:00 local. A local time that
 * does not exist (the clocks jump over it) resolves to the first valid instant
 * after the jump, the same way every time.
 */
function localInstant(day: DateTime, minute: number, zone: string): number {
  const dayOffset = Math.floor(minute / MINUTES_PER_DAY);
  const clock = minute % MINUTES_PER_DAY;
  const target = day.plus({ days: dayOffset });
  return DateTime.fromObject(
    {
      year: target.year,
      month: target.month,
      day: target.day,
      hour: Math.floor(clock / 60),
      minute: clock % 60,
    },
    { zone },
  ).toMillis();
}

/**
 * Expands weekly blocks into concrete instants for every local day that
 * touches [fromMs, toMs). The result is sorted and merged.
 */
export function expandWorkingHours(
  blocks: readonly WeeklyBlock[],
  zone: string,
  fromMs: number,
  toMs: number,
): Interval[] {
  if (blocks.length === 0 || toMs <= fromMs) return [];

  // One day earlier: a block that starts the previous evening can run past midnight into the range.
  const first = DateTime.fromMillis(fromMs, { zone }).startOf('day').minus({ days: 1 });

  const spans: Interval[] = [];
  for (let day = first; day.toMillis() < toMs; day = day.plus({ days: 1 })) {
    for (const block of blocks) {
      if (block.weekday !== day.weekday) continue;
      const start = localInstant(day, block.startMinute, zone);
      const end = localInstant(day, block.endMinute, zone);
      if (Number.isFinite(start) && Number.isFinite(end) && end > start) {
        spans.push({ start, end });
      }
    }
  }
  return normalize(spans);
}

/** Epoch ms of local midnight at the start of the calendar day `isoDate` (YYYY-MM-DD). */
export function startOfLocalDay(isoDate: string, zone: string): number {
  return DateTime.fromISO(isoDate, { zone }).startOf('day').toMillis();
}

/** The local calendar date (YYYY-MM-DD) and clock time (HH:mm) of an instant. */
export function toLocalParts(ms: number, zone: string): { date: string; time: string } {
  const at = DateTime.fromMillis(ms, { zone });
  return { date: at.toFormat('yyyy-MM-dd'), time: at.toFormat('HH:mm') };
}
