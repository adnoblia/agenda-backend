import { Column, CreateDateColumn, Entity, PrimaryColumn, UpdateDateColumn } from 'typeorm';

/** Lo que reserva un cliente: nombre, duración, precio y los márgenes alrededor. */
@Entity({ name: 'services' })
export class BookableService {
  @PrimaryColumn({ type: 'uuid' })
  id!: string;

  @Column({ name: 'tenant_id', type: 'uuid' })
  tenantId!: string;

  @Column({ type: 'text' })
  name!: string;

  @Column({ name: 'duration_minutes', type: 'integer' })
  durationMinutes!: number;

  /** Centavos enteros: el dinero nunca pasa por coma flotante. */
  @Column({ name: 'price_cents', type: 'integer' })
  priceCents!: number;

  @Column({ type: 'text' })
  currency!: string;

  /** Agrupa servicios en la página pública. Texto libre; null si el negocio no la usa. */
  @Column({ type: 'text', nullable: true })
  category!: string | null;

  @Column({ name: 'buffer_before_minutes', type: 'integer' })
  bufferBeforeMinutes!: number;

  @Column({ name: 'buffer_after_minutes', type: 'integer' })
  bufferAfterMinutes!: number;

  @Column({ type: 'boolean' })
  active!: boolean;

  @Column({ name: 'requires_payment', type: 'boolean' })
  requiresPayment!: boolean;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt!: Date;
}
