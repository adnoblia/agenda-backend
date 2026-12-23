import { IsNull, LessThan, MoreThan, type EntityManager } from 'typeorm';
import { WorkingHours } from '../schedules/working-hours.entity.js';
import { ScheduleException } from '../schedules/schedule-exception.entity.js';
import { expandWorkingHours } from './engine/working-time.js';
import type { Interval } from './engine/intervals.js';

export interface ResourceInputs {
  opening: Interval[];
  extraHours: Interval[];
  closed: Interval[];
  /** Periodos bloqueados por reservas que todavía ocupan el recurso. */
  busy: Interval[];
}

export interface ResourceInputsQuery {
  tenantId: string;
  resourceId: string;
  zone: string;
  /** [from, to) en ms desde epoch. */
  from: number;
  to: number;
  /** El instante actual: decide qué retenciones siguen vigentes. */
  now: number;
  /** Una reserva que se está moviendo no debe bloquear su propio horario nuevo. */
  excludeBookingId?: string;
}

/**
 * Todo lo que el motor de disponibilidad necesita para un recurso y un rango: el
 * horario de atención, las excepciones y las reservas vigentes. Lo comparten la
 * consulta pública de disponibilidad y la comprobación de que una reserva está
 * permitida, así ambas coinciden siempre en qué está libre.
 */
export async function loadResourceInputs(
  manager: EntityManager,
  query: ResourceInputsQuery,
): Promise<ResourceInputs> {
  const { tenantId, resourceId, zone, from, to, now } = query;

  const hours = await manager.find(WorkingHours, { where: { tenantId, resourceId } });
  const opening = expandWorkingHours(
    hours.map((h) => ({ weekday: h.weekday, startMinute: h.startMinute, endMinute: h.endMinute })),
    zone,
    from,
    to,
  );

  const overlapping = { startsAt: LessThan(new Date(to)), endsAt: MoreThan(new Date(from)) };
  const exceptions = await manager.find(ScheduleException, {
    where: [
      { tenantId, resourceId, ...overlapping },
      { tenantId, resourceId: IsNull(), ...overlapping },
    ],
  });
  const span = (start: Date, end: Date): Interval => ({ start: start.getTime(), end: end.getTime() });

  // Una retención con el temporizador vencido ya no cuenta, aunque el barredor todavía no la haya marcado como expirada.
  const busyRows: { s: Date; e: Date }[] = await manager.query(
    `SELECT lower(blocked_period) AS s, upper(blocked_period) AS e
       FROM bookings
      WHERE tenant_id = $1
        AND resource_id = $2
        AND status IN ('hold', 'pending', 'confirmed')
        AND (status <> 'hold' OR hold_expires_at > $5)
        AND ($6::uuid IS NULL OR id <> $6)
        AND blocked_period && tstzrange($3, $4, '[)')`,
    [tenantId, resourceId, new Date(from), new Date(to), new Date(now), query.excludeBookingId ?? null],
  );

  return {
    opening,
    extraHours: exceptions.filter((e) => e.kind === 'extra_hours').map((e) => span(e.startsAt, e.endsAt)),
    closed: exceptions.filter((e) => e.kind !== 'extra_hours').map((e) => span(e.startsAt, e.endsAt)),
    busy: busyRows.map((r) => span(r.s, r.e)),
  };
}
