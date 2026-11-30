import { DateTime } from 'luxon';
import { findSlots, type SlotRequest } from './slots.js';
import { expandWorkingHours, startOfLocalDay, toLocalParts, type WeeklyBlock } from './working-time.js';

const MIN = 60_000;
const ZONE = 'America/Argentina/Buenos_Aires';
const ms = (iso: string) => DateTime.fromISO(iso, { setZone: true }).toMillis();

/** Un fixed "now" far before el test days, so lead time never interferes unless un test sets it. */
const NOW = ms('2026-12-01T00:00:00Z');

function request(overrides: Partial<SlotRequest> = {}): SlotRequest {
  const monday: WeeklyBlock[] = [
    { weekday: 1, startMinute: 9 * 60, endMinute: 10 * 60 },
  ];
  const from = startOfLocalDay('2027-01-04', ZONE);
  return {
    zone: ZONE,
    from,
    to: startOfLocalDay('2027-01-05', ZONE),
    now: NOW,
    opening: expandWorkingHours(monday, ZONE, from, startOfLocalDay('2027-01-05', ZONE)),
    extraHours: [],
    closed: [],
    busy: [],
    durationMinutes: 30,
    bufferBeforeMinutes: 0,
    bufferAfterMinutes: 0,
    granularityMinutes: 15,
    minLeadMinutes: 0,
    maxAdvanceDays: 365,
    ...overrides,
  };
}

/** Opening hours on 2027-01-04 (Buenos Aires) between two whole hours. */
function openingFor(fromHour: number, toHour: number) {
  const day = startOfLocalDay('2027-01-04', ZONE);
  return expandWorkingHours(
    [{ weekday: 1, startMinute: fromHour * 60, endMinute: toHour * 60 }],
    ZONE,
    day,
    day + 86_400_000,
  );
}

const localTimes = (slots: { start: number }[], zone = ZONE) =>
  slots.map((s) => toLocalParts(s.start, zone).time);

describe('findSlots', () => {
  it('splits an hour into grid starts that fit the service length', () => {
    const slots = findSlots(request());
    // 30-minute service in un 09:00-10:00 window on un 15-minute grid.
    expect(localTimes(slots)).toEqual(['09:00', '09:15', '09:30']);
  });

  it('does not offer a start whose service would run past the opening hours', () => {
    const slots = findSlots(request({ durationMinutes: 45 }));
    expect(localTimes(slots)).toEqual(['09:00', '09:15']);
  });

  it('keeps the busy periods (buffers included) free for others', () => {
    // Un existing booking 09:00-09:45 already includes its 15-minute buffer.
    const busy = [{ start: ms('2027-01-04T09:00:00-03:00'), end: ms('2027-01-04T09:45:00-03:00') }];
    const slots = findSlots(request({ busy, opening: openingFor(9, 11) }));
    expect(localTimes(slots)[0]).toBe('09:45');
  });

  it('requires the service\'s own preparation buffer to fall inside working hours', () => {
    // 15 minutes of preparation before 09:00 would fall before el opening hours.
    const slots = findSlots(request({ bufferBeforeMinutes: 15, durationMinutes: 30 }));
    expect(localTimes(slots)).toEqual(['09:15', '09:30']);
  });

  it('treats a booking that ends exactly when another starts as no conflict', () => {
    const busy = [{ start: ms('2027-01-04T08:00:00-03:00'), end: ms('2027-01-04T09:00:00-03:00') }];
    expect(localTimes(findSlots(request({ busy })))[0]).toBe('09:00');
  });

  it('removes closed periods such as a holiday for the resource', () => {
    const closed = [{ start: ms('2027-01-04T09:00:00-03:00'), end: ms('2027-01-04T09:20:00-03:00') }];
    expect(localTimes(findSlots(request({ closed })))).toEqual(['09:30']);
  });

  it('opens time outside the usual hours with extra hours', () => {
    const extraHours = [{ start: ms('2027-01-04T18:00:00-03:00'), end: ms('2027-01-04T19:00:00-03:00') }];
    expect(localTimes(findSlots(request({ extraHours })))).toEqual(['09:00', '09:15', '09:30', '18:00', '18:15', '18:30']);
  });

  it('never offers a start in the past', () => {
    const now = ms('2027-01-04T09:20:00-03:00');
    expect(localTimes(findSlots(request({ now })))).toEqual(['09:30']);
  });

  it('honours the minimum lead time', () => {
    const now = ms('2027-01-04T08:00:00-03:00');
    const slots = findSlots(request({ now, minLeadMinutes: 120 }));
    // Nothing before 10:00 is allowed, and el window ends at 10:00: no slots.
    expect(slots).toEqual([]);
  });

  it('honours the maximum advance window', () => {
    const slots = findSlots(request({ now: ms('2026-11-01T00:00:00-03:00'), maxAdvanceDays: 30 }));
    // Monday 2027-01-04 is far beyond 30 days from 2026-11-01.
    expect(slots).toEqual([]);
  });

  it('uses the grid of the local clock, not of UTC', () => {
    // Un block 09:10-10:00 local: el first grid start is 09:15 local, not 09:10 or 09:00.
    const from = startOfLocalDay('2027-01-04', ZONE);
    const opening = expandWorkingHours(
      [{ weekday: 1, startMinute: 9 * 60 + 10, endMinute: 10 * 60 }],
      ZONE,
      from,
      from + 86_400_000,
    );
    const slots = findSlots(request({ opening, durationMinutes: 15 }));
    expect(localTimes(slots)).toEqual(['09:15', '09:30', '09:45']);
  });

  it('keeps offering 09:00 local on the day Madrid moves its clocks', () => {
    const zone = 'Europe/Madrid';
    const from = startOfLocalDay('2027-03-28', zone);
    const to = startOfLocalDay('2027-03-29', zone);
    const opening = expandWorkingHours(
      [{ weekday: 7, startMinute: 9 * 60, endMinute: 10 * 60 }],
      zone,
      from,
      to,
    );
    const slots = findSlots(
      request({ zone, from, to, opening, now: ms('2027-03-01T00:00:00Z'), durationMinutes: 60, granularityMinutes: 30 }),
    );
    expect(localTimes(slots, zone)).toEqual(['09:00']);
    expect(slots[0]!.end - slots[0]!.start).toBe(60 * MIN);
  });

  it('returns no slots when the requested range does not touch the opening hours', () => {
    expect(findSlots(request({ from: startOfLocalDay('2027-02-01', ZONE), to: startOfLocalDay('2027-02-02', ZONE) }))).toEqual([]);
  });
});
