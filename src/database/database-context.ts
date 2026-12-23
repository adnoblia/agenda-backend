import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource, EntityManager } from 'typeorm';

export interface DatabaseScope {
  /** Inquilino cuyas filas pueden ver las consultas (seguridad a nivel de fila). */
  tenantId?: string | null;
  /** Usuario autenticado, usado por políticas como "mis propias membresías". */
  userId?: string | null;
}

/**
 * La única forma en que la aplicación ejecuta consultas sobre datos de un inquilino.
 *
 * Cada llamada abre una transacción y fija `app.tenant_id` / `app.user_id` solo para
 * esa transacción (`set_config(..., true)`), así las conexiones del pool nunca llevan
 * el alcance de un inquilino a otra solicitud. Las políticas de PostgreSQL leen
 * estos valores; una consulta fuera de un alcance no ve ninguna fila de inquilino.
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
   * Solo para los procesos en segundo plano: actúan sobre varios negocios (barrer
   * retenciones, retransmitir el outbox). Las solicitudes web nunca deben llamarlo.
   */
  system<T>(work: (manager: EntityManager) => Promise<T>): Promise<T> {
    return this.dataSource.transaction(async (manager) => {
      await manager.query(`SELECT set_config('app.system', 'on', true)`);
      return work(manager);
    });
  }

  /** Solo tablas globales (usuarios, inquilinos, tokens de renovación). Nunca datos de un inquilino. */
  global<T>(work: (manager: EntityManager) => Promise<T>): Promise<T> {
    return this.run({}, work);
  }
}
