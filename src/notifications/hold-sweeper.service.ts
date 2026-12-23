import { Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { DatabaseContext } from '../database/database-context.js';
import { LOCKS } from './notifications.constants.js';
import { ReminderScheduler } from './reminder-scheduler.service.js';

/**
 * Marca como expiradas las retenciones con el temporizador vencido, para que la tabla refleje
 * lo que las reglas de disponibilidad ya ignoran. Una instancia a la vez, mediante un bloqueo consultivo.
 * El conciliador también se ejecuta aquí, cada hora, para restaurar los recordatorios perdidos.
 */
@Injectable()
export class HoldSweeper {
  private readonly logger = new Logger(HoldSweeper.name);

  constructor(
    private readonly db: DatabaseContext,
    private readonly reminders: ReminderScheduler,
  ) {}

  @Interval(60_000)
  async sweep(): Promise<void> {
    try {
      await this.expireHolds();
    } catch (error) {
      this.logger.error(`Hold sweep failed: ${(error as Error).message}`);
    }
  }

  @Interval(60 * 60_000)
  async reconcileReminders(): Promise<void> {
    try {
      const locked = await this.db.system(async (em) => {
        const [{ ok }] = (await em.query(`SELECT pg_try_advisory_xact_lock($1) AS ok`, [LOCKS.reconciler])) as {
          ok: boolean;
        }[];
        return ok;
      });
      if (locked) await this.reminders.reconcile();
    } catch (error) {
      this.logger.error(`Reminder reconcile failed: ${(error as Error).message}`);
    }
  }

  async expireHolds(): Promise<number> {
    return this.db.system(async (em) => {
      const [{ ok }] = (await em.query(`SELECT pg_try_advisory_xact_lock($1) AS ok`, [LOCKS.sweeper])) as {
        ok: boolean;
      }[];
      if (!ok) return 0;

      const [expired] = (await em.query(
        `UPDATE bookings SET status = 'expired', updated_at = now()
          WHERE status = 'hold' AND hold_expires_at <= now()
          RETURNING id, tenant_id`,
      )) as [{ id: string; tenant_id: string }[], number];

      for (const row of expired) {
        await em.query(
          `INSERT INTO booking_events (tenant_id, booking_id, actor_user_id, action, from_status, to_status, payload)
           VALUES ($1, $2, NULL, 'hold_expired', 'hold', 'expired', '{}'::jsonb)`,
          [row.tenant_id, row.id],
        );
      }
      return expired.length;
    });
  }
}
