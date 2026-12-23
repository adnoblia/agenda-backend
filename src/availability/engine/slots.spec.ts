import { DateTime } from 'luxon';
import { findSlots, type SlotRequest } from './slots.js';
import { expandWorkingHours, startOfLocalDay, toLocalParts, type WeeklyBlock } from './working-time.js';

const MIN = 60_000;
const ZONE = 'America/Argentina/Buenos_Aires';
const ms = (iso: string) => DateTime.fromISO(iso, { setZone: true }).toMillis();

/** Un "ahora" fijo muy anterior a los días de prueba, para que la antelación mínima nunca interfiera salvo que una prueba la fije. */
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

/** Horario de atención el 2027-01-04 (Buenos Aires) entre dos horas en punto. */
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
    // Servicio de 30 minutos en una ventana de 09:00 a 10:00 con una cuadrícula de 15 minutos.
    expect(localTimes(slots)).toEqual(['09:00', '09:15', '09:30']);
  });

  it('does not offer a start whose service would run past the opening hours', () => {
    const slots = findSlots(request({ durationMinutes: 45 }));
    expect(localTimes(slots)).toEqual(['09:00', '09:15']);
  });

  it('keeps the busy periods (buffers included) free for others', () => {
    // Una reserva existente de 09:00 a 09:45 ya incluye su margen de 15 minutos.
    const busy = [{ start: ms('2027-01-04T09:00:00-03:00'), end: ms('2027-01-04T09:45:00-03:00') }];
    const slots = findSlots(request({ busy, opening: openingFor(9, 11) }));
    expect(localTimes(slots)[0]).toBe('09:45');
  });

  it('requires the service\'s own preparation buffer to fall inside working hours', () => {
    // 15 minutos de preparación antes de las 09:00 caerían fuera del horario de atención.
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
    // No se permite nada antes de las 10:00, y la ventana termina a las 10:00: no hay horarios.
    expect(slots).toEqual([]);
  });

  it('honours the maximum advance window', () => {
    const slots = findSlots(request({ now: ms('2026-11-01T00:00:00-03:00'), maxAdvanceDays: 30 }));
    // El lunes 2027-01-04 está mucho más allá de 30 días desde el 2026-11-01.
    expect(slots).toEqual([]);
  });

  it('uses the grid of the local clock, not of UTC', () => {
    // Un bloque de 09:10 a 10:00 local: el primer inicio de la cuadrícula es 09:15 local, no 09:10 ni 09:00.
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
