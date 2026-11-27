import { Column, Entity, PrimaryColumn, UpdateDateColumn, CreateDateColumn } from 'typeorm';

/** Booking policies of one tenant. Times are in minutes or hours, as named. */
@Entity({ name: 'tenant_settings' })
export class TenantSettings {
  @PrimaryColumn({ name: 'tenant_id', type: 'uuid' })
  tenantId!: string;

  @Column({ name: 'min_lead_minutes', type: 'integer' })
  minLeadMinutes!: number;

  @Column({ name: 'max_advance_days', type: 'integer' })
  maxAdvanceDays!: number;

  @Column({ name: 'cancel_free_until_hours', type: 'integer' })
  cancelFreeUntilHours!: number;

  @Column({ name: 'reschedule_free_until_hours', type: 'integer' })
  rescheduleFreeUntilHours!: number;

  @Column({ name: 'max_active_bookings_per_customer', type: 'integer' })
  maxActiveBookingsPerCustomer!: number;

  @Column({ name: 'auto_confirm', type: 'boolean' })
  autoConfirm!: boolean;

  @Column({ name: 'hold_minutes', type: 'integer' })
  holdMinutes!: number;

  @Column({ name: 'slot_granularity_minutes', type: 'integer' })
  slotGranularityMinutes!: number;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt!: Date;
}
