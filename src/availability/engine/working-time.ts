import { DateTime } from 'luxon';
import { normalize, type Interval } from './intervals.js';

/** Un bloque semanal en la hora local del recurso. Minutos desde la medianoche local; 1440 = la medianoche siguiente. */
export interface WeeklyBlock {
  /** Día de la semana ISO: 1 = lunes ... 7 = domingo. */
  weekday: number;
  startMinute: number;
  endMinute: number;
}

const MINUTES_PER_DAY = 1440;

/**
 * El instante que está `minute` minutos después de la medianoche local de `day`, en `zone`.
 *
 * Se construye a partir de los campos del calendario, nunca sumando pasos de 60 minutos a la
 * medianoche: en un día de cambio de horario, las "09:00" deben seguir siendo las 09:00 locales.
 * Una hora local que no existe (el reloj la salta) se resuelve al primer instante válido
 * después del salto, siempre de la misma forma.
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
 * Expande los bloques semanales en instantes concretos para cada día local que
 * toca [fromMs, toMs). El resultado está ordenado y unido.
 */
export function expandWorkingHours(
  blocks: readonly WeeklyBlock[],
  zone: string,
  fromMs: number,
  toMs: number,
): Interval[] {
  if (blocks.length === 0 || toMs <= fromMs) return [];

  // Un día antes: un bloque que empieza la noche anterior puede pasar la medianoche y entrar en el rango.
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

/** Ms desde epoch de la medianoche local al inicio del día de calendario `isoDate` (AAAA-MM-DD). */
export function startOfLocalDay(isoDate: string, zone: string): number {
  return DateTime.fromISO(isoDate, { zone }).startOf('day').toMillis();
}

/** La fecha local (AAAA-MM-DD) y la hora de reloj (HH:mm) de un instante. */
export function toLocalParts(ms: number, zone: string): { date: string; time: string } {
  const at = DateTime.fromMillis(ms, { zone });
  return { date: at.toFormat('yyyy-MM-dd'), time: at.toFormat('HH:mm') };
}
