import { Column, CreateDateColumn, Entity, PrimaryColumn, UpdateDateColumn } from 'typeorm';

/** What a customer books: name, length, price and the buffers around it. */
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

  /** Integer cents: money never goes through floating point. */
  @Column({ name: 'price_cents', type: 'integer' })
  priceCents!: number;

  @Column({ type: 'text' })
  currency!: string;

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
