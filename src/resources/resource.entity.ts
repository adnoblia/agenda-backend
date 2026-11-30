import { Column, CreateDateColumn, Entity, PrimaryColumn, UpdateDateColumn } from 'typeorm';

export type ResourceType = 'staff' | 'room' | 'court' | 'equipment';

/** Anything that can be booked: un person's agenda, un room, un court, un machine. */
@Entity({ name: 'resources' })
export class Resource {
  @PrimaryColumn({ type: 'uuid' })
  id!: string;

  @Column({ name: 'tenant_id', type: 'uuid' })
  tenantId!: string;

  @Column({ type: 'text' })
  type!: ResourceType;

  @Column({ type: 'text' })
  name!: string;

  /** El location this resource works in. Its zone applies unless el resource sets its own. */
  @Column({ name: 'location_id', type: 'uuid', nullable: true })
  locationId!: string | null;

  /** El membership whose agenda this is (staff resources only). */
  @Column({ name: 'membership_id', type: 'uuid', nullable: true })
  membershipId!: string | null;

  @Column({ name: 'accepts_bookings', type: 'boolean' })
  acceptsBookings!: boolean;

  @Column({ type: 'boolean' })
  active!: boolean;

  @Column({ type: 'text', nullable: true })
  timezone!: string | null;

  @Column({ type: 'text', nullable: true })
  color!: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt!: Date;
}
