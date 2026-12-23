import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';
import type { BookingStatus } from './booking-state.js';

/** Un paso en el historial de una reserva. Solo se agregan filas. */
@Entity({ name: 'booking_events' })
export class BookingEvent {
  @PrimaryGeneratedColumn('identity', { type: 'bigint' })
  id!: string;

  @Column({ name: 'tenant_id', type: 'uuid' })
  tenantId!: string;

  @Column({ name: 'booking_id', type: 'uuid' })
  bookingId!: string;

  @Column({ name: 'actor_user_id', type: 'uuid', nullable: true })
  actorUserId!: string | null;

  @Column({ type: 'text' })
  action!: string;

  @Column({ name: 'from_status', type: 'text', nullable: true })
  fromStatus!: BookingStatus | null;

  @Column({ name: 'to_status', type: 'text' })
  toStatus!: BookingStatus;

  @Column({ type: 'jsonb' })
  payload!: Record<string, unknown>;
}
