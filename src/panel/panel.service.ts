import { Injectable } from '@nestjs/common';
import type { BookingReadScope } from '../tenancy/tenant.policy.js';
import { DatabaseContext } from '../database/database-context.js';
import { Resource, type ResourceType } from '../resources/resource.entity.js';
import { Tenant } from '../tenants/tenant.entity.js';
import { loadResourceInputs } from '../availability/resource-inputs.js';
import { zoneOf } from '../locations/zone.js';
import { normalize, subtract, union, type Interval } from '../availability/engine/intervals.js';
import { BookingsService, type BookingView } from '../bookings/bookings.service.js';
import type { PanelRange } from './panel.schemas.js';

const MINUTE = 60_000;

export interface ResourceMetrics {
  resourceId: string;
  name: string;
  type: ResourceType;
  openMinutes: number;
  bookedMinutes: number;
  occupancy: number;
}

export interface PanelMetrics {
  from: string;
  to: string;
  counts: Record<string, number>;
  bookedMinutes: number;
  openMinutes: number;
  /** Tiempo reservado sobre tiempo abierto, de 0 a 1. */
  occupancy: number;
  /** Canceladas sobre todas las reservas que alguna vez se confirmaron o se solicitaron. */
  cancellationRate: number;
  /** Inasistencias sobre las citas cuya hora ya llegó (completadas o inasistencias). */
  noShowRate: number;
  resources: ResourceMetrics[];
}

export interface CalendarView {
  resources: { id: string; name: string; type: ResourceType; membershipId: string | null }[];
  bookings: BookingView[];
}

/** Suma de la duración de los tramos, en minutos. */
function minutes(spans: readonly Interval[]): number {
  return spans.reduce((total, s) => total + (s.end - s.start) / MINUTE, 0);
}

function ratio(part: number, whole: number): number {
  return whole === 0 ? 0 : Math.round((part / whole) * 1000) / 1000;
}

@Injectable()
export class PanelService {
  constructor(
    private readonly db: DatabaseContext,
    private readonly bookings: BookingsService,
  ) {}

  /** Reservas y recursos que quien llama puede ver, agrupados para la vista de agenda. */
  async calendar(
    tenantId: string,
    scope: BookingReadScope,
    range: PanelRange,
  ): Promise<CalendarView> {
    const resources = await this.db.withTenant(tenantId, (em) =>
      em.find(Resource, {
        where: scope.all ? { tenantId, active: true } : { tenantId, active: true, membershipId: scope.membershipId },
        order: { name: 'ASC' },
      }),
    );
    const bookings = await this.bookings.list(tenantId, scope, {
      from: range.from,
      to: range.to,
    });
    return {
      resources: resources.map((r) => ({ id: r.id, name: r.name, type: r.type, membershipId: r.membershipId })),
      bookings,
    };
  }

  async metrics(tenantId: string, range: PanelRange): Promise<PanelMetrics> {
    const from = Date.parse(range.from);
    const to = Date.parse(range.to);

    return this.db.withTenant(tenantId, async (em) => {
      const tenant = await em.findOneByOrFail(Tenant, { id: tenantId });
      const resources = await em.find(Resource, { where: { tenantId, active: true }, order: { name: 'ASC' } });
      const window = [tenantId, range.from, range.to] as const;

      const statusRows = (await em.query(
        `SELECT status, count(*)::int AS n FROM bookings
          WHERE tenant_id = $1 AND starts_at >= $2 AND starts_at < $3
          GROUP BY status`,
        window,
      )) as { status: string; n: number }[];
      const counts: Record<string, number> = {};
      for (const row of statusRows) counts[row.status] = row.n;

      const bookedRows = (await em.query(
        `SELECT resource_id, coalesce(sum(duration_minutes), 0)::int AS minutes FROM bookings
          WHERE tenant_id = $1 AND starts_at >= $2 AND starts_at < $3
            AND status IN ('confirmed', 'completed', 'no_show')
          GROUP BY resource_id`,
        window,
      )) as { resource_id: string; minutes: number }[];
      const bookedByResource = new Map(bookedRows.map((r) => [r.resource_id, r.minutes]));

      const now = Date.now();
      const perResource: ResourceMetrics[] = [];
      for (const resource of resources) {
        const inputs = await loadResourceInputs(em, {
          tenantId,
          resourceId: resource.id,
          zone: await zoneOf(em, resource, tenant.timezone),
          from,
          to,
          now,
        });
        // Tiempo abierto: el horario más las horas extra, menos todo lo cerrado.
        const open = minutes(subtract(union(inputs.opening, inputs.extraHours), normalize(inputs.closed)));
        const booked = bookedByResource.get(resource.id) ?? 0;
        perResource.push({
          resourceId: resource.id,
          name: resource.name,
          type: resource.type,
          openMinutes: Math.round(open),
          bookedMinutes: booked,
          occupancy: ratio(booked, open),
        });
      }

      const openTotal = perResource.reduce((t, r) => t + r.openMinutes, 0);
      const bookedTotal = perResource.reduce((t, r) => t + r.bookedMinutes, 0);
      const c = (s: string) => counts[s] ?? 0;
      const requested = c('pending') + c('confirmed') + c('completed') + c('no_show') + c('cancelled');
      const appointmentsDue = c('completed') + c('no_show');

      return {
        from: range.from,
        to: range.to,
        counts,
        bookedMinutes: bookedTotal,
        openMinutes: openTotal,
        occupancy: ratio(bookedTotal, openTotal),
        cancellationRate: ratio(c('cancelled'), requested),
        noShowRate: ratio(c('no_show'), appointmentsDue),
        resources: perResource,
      };
    });
  }
}
