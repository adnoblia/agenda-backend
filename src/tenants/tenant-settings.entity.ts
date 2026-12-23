import { Column, Entity, PrimaryColumn, UpdateDateColumn, CreateDateColumn } from 'typeorm';

/** Políticas de reserva de un inquilino. Los tiempos están en minutos o en horas, según el nombre. */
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

  /** Si false, la reserva se puede hacer sin teléfono (salvo que un servicio pida pago). */
  @Column({ name: 'require_customer_phone', type: 'boolean' })
  requireCustomerPhone!: boolean;

  @Column({ name: 'payment_holder', type: 'text', nullable: true })
  paymentHolder!: string | null;

  @Column({ name: 'payment_account', type: 'text', nullable: true })
  paymentAccount!: string | null;

  @Column({ name: 'payment_alias', type: 'text', nullable: true })
  paymentAlias!: string | null;

  /** WhatsApp del negocio, en E.164: ahí el cliente envía el comprobante de pago. */
  @Column({ name: 'whatsapp_phone', type: 'text', nullable: true })
  whatsappPhone!: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt!: Date;
}
