import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource, EntityManager } from 'typeorm';

export interface DatabaseScope {
  /** Tenant whose rows the queries may see (row-level security). */
  tenantId?: string | null;
  /** Authenticated user, used by policies such as "my own memberships". */
  userId?: string | null;
}

/**
 * The only way the application runs queries against tenant data.
 *
 * Each call opens a transaction and sets `app.tenant_id` / `app.user_id` for
 * that transaction only (`set_config(..., true)`), so pooled connections never
 * carry one tenant's scope into another request. The PostgreSQL policies read
 * these settings; a query outside a scope sees no tenant rows at all.
 */
@Injectable()
export class DatabaseContext {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  run<T>(
    scope: DatabaseScope,
    work: (manager: EntityManager) => Promise<T>,
  ): Promise<T> {
    return this.dataSource.transaction(async (manager) => {
      await manager.query(
        `SELECT set_config('app.tenant_id', $1, true),
                set_config('app.user_id', $2, true)`,
        [scope.tenantId ?? '', scope.userId ?? ''],
      );
      return work(manager);
    });
  }

  withTenant<T>(
    tenantId: string,
    work: (manager: EntityManager) => Promise<T>,
    userId?: string,
  ): Promise<T> {
    return this.run({ tenantId, userId }, work);
  }

  withUser<T>(
    userId: string,
    work: (manager: EntityManager) => Promise<T>,
  ): Promise<T> {
    return this.run({ userId }, work);
  }

  /**
   * For background workers only: they act across businesses (sweeping holds,
   * relaying the outbox). Web requests must never call this.
   */
  system<T>(work: (manager: EntityManager) => Promise<T>): Promise<T> {
    return this.dataSource.transaction(async (manager) => {
      await manager.query(`SELECT set_config('app.system', 'on', true)`);
      return work(manager);
    });
  }

  /** Global tables only (users, tenants, refresh tokens). Never tenant data. */
  global<T>(work: (manager: EntityManager) => Promise<T>): Promise<T> {
    return this.run({}, work);
  }
}
