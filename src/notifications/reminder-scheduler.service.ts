import { Injectable, Logger } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { DatabaseContext } from '../database/database-context.js';
import { TenantSettings } from '../tenants/tenant-settings.entity.js';
import {
  NOTIFICATIONS_QUEUE,
  REMINDER_OFFSETS_MINUTES,
  SEND_REMINDER_JOB,
  SEND_WHATSAPP_REMINDER_JOB,
  reminderJobId,
  whatsappReminderJobId,
} from './notifications.constants.js';
import { horarioRecordatorioWhatsApp } from './whatsapp-timing.js';

const MINUTE = 60_000;

/**
 * Los recordatorios son tareas diferidas. Programarlos es idempotente (el id de la tarea se
 * deriva de la reserva), cancelarlos busca la tarea por id, y el conciliador
 * vuelve a poner los que se hayan perdido con un Redis caído.
 */
@Injectable()
export class ReminderScheduler {
  private readonly logger = new Logger(ReminderScheduler.name);

  constructor(
    @InjectQueue(NOTIFICATIONS_QUEUE) private readonly queue: Queue,
    private readonly db: DatabaseContext,
  ) {}

  /**
   * Programa los recordatorios por correo y el recordatorio de WhatsApp de una reserva confirmada.
   * El de WhatsApp sale una hora antes de que se cierre la ventana de cancelación.
   */
  async schedule(
    tenantId: string,
    bookingId: string,
    startsAt: Date,
    cancelFreeUntilHours: number,
    now = new Date(),
  ): Promise<void> {
    for (const offset of REMINDER_OFFSETS_MINUTES) {
      const delay = startsAt.getTime() - offset * MINUTE - now.getTime();
      if (delay <= 0) continue; // ese momento ya pasó
      await this.queue.add(
        SEND_REMINDER_JOB,
        { tenantId, bookingId, offsetMinutes: offset, startsAt: startsAt.toISOString() },
        {
          jobId: reminderJobId(bookingId, offset),
          delay,
          removeOnComplete: { count: 1_000 },
          removeOnFail: { count: 5_000 },
        },
      );
    }

    const horarioWhatsApp = horarioRecordatorioWhatsApp(startsAt, cancelFreeUntilHours);
    const delay = horarioWhatsApp.getTime() - now.getTime();
    if (delay > 0) {
      await this.queue.add(
        SEND_WHATSAPP_REMINDER_JOB,
        { tenantId, bookingId, startsAt: startsAt.toISOString() },
        {
          jobId: whatsappReminderJobId(bookingId),
          delay,
          removeOnComplete: { count: 1_000 },
          removeOnFail: { count: 5_000 },
        },
      );
    }
  }

  /** Quita los recordatorios de una reserva que se canceló o se movió. Si faltan tareas, no pasa nada. */
  async cancel(bookingId: string): Promise<void> {
    const ids = [
      ...REMINDER_OFFSETS_MINUTES.map((offset) => reminderJobId(bookingId, offset)),
      whatsappReminderJobId(bookingId),
    ];
    for (const id of ids) {
      const job = await this.queue.getJob(id);
      if (!job) continue;
      try {
        await job.remove();
      } catch (error) {
        // Ya se está ejecutando: la propia verificación de la reserva que hace el recordatorio impide que se envíe.
        this.logger.warn(`Could not remove reminder ${job.id}: ${(error as Error).message}`);
      }
    }
  }

  /** La ventana de cancelación del inquilino, que define cuándo sale el recordatorio de WhatsApp. */
  async cancelFreeUntilHours(tenantId: string): Promise<number> {
    const settings = await this.db.withTenant(tenantId, (em) => em.findOneByOrFail(TenantSettings, { tenantId }));
    return settings.cancelFreeUntilHours;
  }

  /** Vuelve a poner los recordatorios de las próximas reservas confirmadas. Se puede ejecutar a menudo: las tareas existentes se conservan. */
  async reconcile(): Promise<number> {
    // La configuración es por inquilino y el contexto de sistema no la puede leer, así que se recorre inquilino por inquilino.
    const tenants = (await this.db.system((em) =>
      em.query(`SELECT DISTINCT tenant_id FROM bookings WHERE status = 'confirmed' AND starts_at > now()`),
    )) as { tenant_id: string }[];

    let total = 0;
    for (const { tenant_id: tenantId } of tenants) {
      const cancelHours = await this.cancelFreeUntilHours(tenantId);
      // Un recordatorio de WhatsApp puede vencer hasta (horas de cancelación + 1) antes del inicio, así que se mira hasta ese punto.
      const lookAheadHours = Math.max(25, cancelHours + 1);
      const upcoming = (await this.db.system((em) =>
        em.query(
          `SELECT id, starts_at FROM bookings
            WHERE tenant_id = $1 AND status = 'confirmed' AND starts_at > now()
              AND starts_at < now() + make_interval(hours => $2)`,
          [tenantId, lookAheadHours],
        ),
      )) as { id: string; starts_at: Date }[];
      for (const row of upcoming) {
        await this.schedule(tenantId, row.id, new Date(row.starts_at), cancelHours);
      }
      total += upcoming.length;
    }
    return total;
  }
}
