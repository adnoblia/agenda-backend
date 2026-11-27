import { Column, Entity, PrimaryColumn } from 'typeorm';

/** Which resource offers which service, optionally with its own duration or price. */
@Entity({ name: 'resource_services' })
export class ResourceService {
  @PrimaryColumn({ name: 'resource_id', type: 'uuid' })
  resourceId!: string;

  @PrimaryColumn({ name: 'service_id', type: 'uuid' })
  serviceId!: string;

  @Column({ name: 'tenant_id', type: 'uuid' })
  tenantId!: string;

  @Column({ name: 'duration_override_minutes', type: 'integer', nullable: true })
  durationOverrideMinutes!: number | null;

  @Column({ name: 'price_override_cents', type: 'integer', nullable: true })
  priceOverrideCents!: number | null;
}
