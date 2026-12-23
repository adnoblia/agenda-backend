import { DateTime } from 'luxon';
import { expandWorkingHours, startOfLocalDay, toLocalParts, type WeeklyBlock } from './working-time.js';

const MIN = 60_000;
const at = (iso: string) => DateTime.fromISO(iso, { setZone: true }).toMillis();

/** De lunes a viernes, de 09:00 a 13:00 y de 15:00 a 19:00 (en minutos desde la medianoche). */
const weekdaySplit: WeeklyBlock[] = [1, 2, 3, 4, 5].flatMap((weekday) => [
  { weekday, startMinute: 9 * 60, endMinute: 13 * 60 },
  { weekday, startMinute: 15 * 60, endMinute: 19 * 60 },
]);

describe('expandWorkingHours', () => {
  it('turns weekly blocks into instants for each local day', () => {
    // Lunes 2027-01-04 y martes 2027-01-05 en Buenos Aires (UTC-3, sin horario de verano).
    const from = startOfLocalDay('2027-01-04', 'America/Argentina/Buenos_Aires');
    const to = startOfLocalDay('2027-01-06', 'America/Argentina/Buenos_Aires');

    const spans = expandWorkingHours(weekdaySplit, 'America/Argentina/Buenos_Aires', from, to);

    expect(spans).toEqual([
      { start: at('2027-01-04T09:00:00-03:00'), end: at('2027-01-04T13:00:00-03:00') },
      { start: at('2027-01-04T15:00:00-03:00'), end: at('2027-01-04T19:00:00-03:00') },
      { start: at('2027-01-05T09:00:00-03:00'), end: at('2027-01-05T13:00:00-03:00') },
      { start: at('2027-01-05T15:00:00-03:00'), end: at('2027-01-05T19:00:00-03:00') },
    ]);
  });

  it('keeps 09:00 local across the spring DST change in Madrid', () => {
    // Europe/Madrid pasa al horario de verano el 2027-03-28 (02:00 -> 03:00).
    const zone = 'Europe/Madrid';
    const blocks: WeeklyBlock[] = [
      { weekday: 6, startMinute: 9 * 60, endMinute: 10 * 60 },
      { weekday: 7, startMinute: 9 * 60, endMinute: 10 * 60 },
    ];
    const spans = expandWorkingHours(
      blocks,
      zone,
      startOfLocalDay('2027-03-27', zone),
      startOfLocalDay('2027-03-30', zone),
    );

    const [saturday, sunday] = spans;
    expect(toLocalParts(saturday!.start, zone)).toEqual({ date: '2027-03-27', time: '09:00' });
    // El 28 de marzo es el día del cambio; las 09:00 siguen siendo las 09:00 en el reloj de pared.
    expect(toLocalParts(sunday!.start, zone)).toEqual({ date: '2027-03-28', time: '09:00' });
    expect(sunday!.end - sunday!.start).toBe(60 * MIN);
  });

  it('resolves a start inside a skipped hour deterministically to a valid instant', () => {
    // Santiago adelanta la hora el 2026-09-06 a las 00:00 -> 01:00, así que las 00:30 no existen.
    const zone = 'America/Santiago';
    const blocks: WeeklyBlock[] = [{ weekday: 7, startMinute: 30, endMinute: 2 * 60 }];
    const spans = expandWorkingHours(
      blocks,
      zone,
      startOfLocalDay('2026-09-05', zone),
      startOfLocalDay('2026-09-08', zone),
    );

    expect(spans.length).toBe(1);
    expect(Number.isFinite(spans[0]!.start)).toBe(true);
    expect(spans[0]!.end).toBeGreaterThan(spans[0]!.start);
  });

  it('expands a block ending at midnight into the next day', () => {
    const zone = 'UTC';
    const spans = expandWorkingHours(
      [{ weekday: 1, startMinute: 22 * 60, endMinute: 1440 }],
      zone,
      startOfLocalDay('2027-01-04', zone),
      startOfLocalDay('2027-01-05', zone),
    );
    expect(spans).toEqual([
      { start: at('2027-01-04T22:00:00Z'), end: at('2027-01-05T00:00:00Z') },
    ]);
  });

  it('returns nothing for an empty range or no blocks', () => {
    expect(expandWorkingHours([], 'UTC', 0, MIN * 60 * 24)).toEqual([]);
    expect(expandWorkingHours(weekdaySplit, 'UTC', 10, 10)).toEqual([]);
  });
});
