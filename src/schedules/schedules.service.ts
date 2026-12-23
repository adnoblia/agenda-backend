import { Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { AuthorizationService } from '@nestjs/authorization';
import { IsNull, type EntityManager } from 'typeorm';
import { DatabaseContext } from '../database/database-context.js';
import { isPgError, PG_EXCLUSION_VIOLATION } from '../database/pg-errors.js';
import { DomainError } from '../common/errors/domain.error.js';
import { toClockTime, toMinutes } from '../common/validators/time.js';
import { AuditService } from '../audit/audit.service.js';
import { Resource } from '../resources/resource.entity.js';
import { TenantPolicy } from '../tenancy/tenant.policy.js';
import { User } from '../identity/user.entity.js';
import { WorkingHours } from './working-hours.entity.js';
import { ScheduleException } from './schedule-exception.entity.js';
import type { CreateException, ReplaceWorkingHours } from './schedules.schemas.js';

export interface WorkingBlockView {
  weekday: number;
  start: string;
  end: string;
}

export interface ExceptionView {
  id: string;
  resourceId: string | null;
  kind: ScheduleException['kind'];
  startsAt: string;
  endsAt: string;
  reason: string | null;
}

@Injectable()
export class SchedulesService {
  constructor(
    private readonly db: DatabaseContext,
    private readonly audit: AuditService,
    private readonly authorization: AuthorizationService,
  ) {}

  // ---- horario laboral semanal ---------------------------------------------

  async getWorkingHours(tenantId: string, resourceId: string): Promise<WorkingBlockView[]> {
    return this.db.withTenant(tenantId, async (manager) => {
      await this.requireResource(manager, tenantId, resourceId);
      const rows = await manager.find(WorkingHours, {
        where: { tenantId, resourceId },
        order: { weekday: 'ASC', startMinute: 'ASC' },
      });
      return rows.map(toBlock);
    });
  }

  /** Reemplaza la semana completa. La base de datos rechaza los bloques que se solapan. */
  async replaceWorkingHours(
    user: User,
    tenantId: string,
    resourceId: string,
    input: ReplaceWorkingHours,
  ): Promise<WorkingBlockView[]> {
    await this.authorization.authorize(TenantPolicy, 'canManageSchedule', user, tenantId, resourceId);

    await this.db.withTenant(
      tenantId,
      async (manager) => {
        await this.requireResource(manager, tenantId, resourceId);
        await manager.delete(WorkingHours, { tenantId, resourceId });

        if (input.hours.length > 0) {
          await manager.insert(
            WorkingHours,
            input.hours.map((b) => ({
              id: randomUUID(),
              tenantId,
              resourceId,
              weekday: b.weekday,
              startMinute: toMinutes(b.start),
              endMinute: toMinutes(b.end),
            })),
          );
        }
        await this.audit.record(manager, {
          tenantId,
          actorUserId: user.id,
          entity: 'working_hours',
          entityId: resourceId,
          action: 'update',
          diff: { hours: input.hours },
        });
      },
      user.id,
    ).catch((error: unknown) => {
      if (isPgError(error, PG_EXCLUSION_VIOLATION)) {
        throw new DomainError('HOURS_OVERLAP', 'Two working blocks on the same day overlap', 409);
      }
      throw error;
    });

    return this.getWorkingHours(tenantId, resourceId);
  }

  // ---- excepciones de horario ----------------------------------------------

  async listExceptions(tenantId: string, resourceId?: string): Promise<ExceptionView[]> {
    return this.db.withTenant(tenantId, async (manager) => {
      // La lista de un recurso incluye las excepciones de todo el negocio que se le aplican.
      const where = resourceId
        ? [
            { tenantId, resourceId },
            { tenantId, resourceId: IsNull() },
          ]
        : { tenantId };
      const rows = await manager.find(ScheduleException, {
        where,
        order: { startsAt: 'ASC' },
      });
      return rows.map(toException);
    });
  }

  async createException(
    user: User,
    tenantId: string,
    input: CreateException,
  ): Promise<ExceptionView> {
    await this.authorizeScope(user, tenantId, input.resourceId ?? null);

    const id = randomUUID();
    await this.db.withTenant(
      tenantId,
      async (manager) => {
        if (input.resourceId) await this.requireResource(manager, tenantId, input.resourceId);
        await manager.insert(ScheduleException, {
          id,
          tenantId,
          resourceId: input.resourceId ?? null,
          kind: input.kind,
          startsAt: new Date(input.startsAt),
          endsAt: new Date(input.endsAt),
          reason: input.reason ?? null,
        });
        await this.audit.record(manager, {
          tenantId,
          actorUserId: user.id,
          entity: 'schedule_exception',
          entityId: id,
          action: 'create',
          diff: { ...input },
        });
      },
      user.id,
    );

    const [created] = await this.listExceptions(tenantId).then((all) =>
      all.filter((e) => e.id === id),
    );
    if (!created) throw new NotFoundException('Exception not found');
    return created;
  }

  async deleteException(user: User, tenantId: string, exceptionId: string): Promise<void> {
    const existing = await this.db.withTenant(tenantId, (manager) =>
      manager.findOne(ScheduleException, { where: { id: exceptionId, tenantId } }),
    );
    if (!existing) throw new NotFoundException('Exception not found');
    await this.authorizeScope(user, tenantId, existing.resourceId);

    await this.db.withTenant(
      tenantId,
      async (manager) => {
        await manager.delete(ScheduleException, { id: exceptionId, tenantId });
        await this.audit.record(manager, {
          tenantId,
          actorUserId: user.id,
          entity: 'schedule_exception',
          entityId: exceptionId,
          action: 'delete',
          diff: { kind: existing.kind, startsAt: existing.startsAt, endsAt: existing.endsAt },
        });
      },
      user.id,
    );
  }

  /**
   * Las excepciones de todo el negocio requieren `schedules.manage.any`; las excepciones
   * propias de un recurso siguen la regla del horario de ese recurso.
   */
  private async authorizeScope(user: User, tenantId: string, resourceId: string | null): Promise<void> {
    if (resourceId === null) {
      await this.authorization.authorize(TenantPolicy, 'can', user, tenantId, 'schedules.manage.any');
      return;
    }
    await this.authorization.authorize(TenantPolicy, 'canManageSchedule', user, tenantId, resourceId);
  }

  private async requireResource(
    manager: EntityManager,
    tenantId: string,
    resourceId: string,
  ): Promise<Resource> {
    const resource = await manager.findOne(Resource, { where: { id: resourceId, tenantId } });
    if (!resource) throw new NotFoundException('Resource not found');
    return resource;
  }
}

function toBlock(row: WorkingHours): WorkingBlockView {
  return {
    weekday: row.weekday,
    start: toClockTime(row.startMinute),
    end: toClockTime(row.endMinute),
  };
}

function toException(row: ScheduleException): ExceptionView {
  return {
    id: row.id,
    resourceId: row.resourceId,
    kind: row.kind,
    startsAt: row.startsAt.toISOString(),
    endsAt: row.endsAt.toISOString(),
    reason: row.reason,
  };
}
