import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { EntityManager } from 'typeorm';

export type OutboxType =
  | 'booking.confirmed'
  | 'booking.requested'
  | 'booking.payment_requested'
  | 'booking.rescheduled'
  | 'booking.cancelled';

export interface OutboxRecord {
  tenantId: string;
  type: OutboxType;
  bookingId: string;
  payload: Record<string, unknown>;
}

/**
 * El outbox transaccional. Un mensaje se escribe en la misma transacción que
 * el cambio que anuncia: si la reserva se confirma, el mensaje existe; si se revierte,
 * no existe ninguno de los dos. Después, un relay mueve los mensajes pendientes a la cola
 * de tareas, así una notificación nunca se pierde y nunca se envía por un cambio
 * que no ocurrió.
 */
@Injectable()
export class OutboxService {
  async record(manager: EntityManager, message: OutboxRecord): Promise<string> {
    const id = randomUUID();
    await manager.query(
      `INSERT INTO outbox_messages (id, tenant_id, type, booking_id, payload)
       VALUES ($1, $2, $3, $4, $5::jsonb)`,
      [id, message.tenantId, message.type, message.bookingId, JSON.stringify(message.payload)],
    );
    return id;
  }
}
