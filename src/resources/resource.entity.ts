import { Column, CreateDateColumn, Entity, PrimaryColumn, UpdateDateColumn } from 'typeorm';

export type ResourceType = 'staff' | 'room' | 'court' | 'equipment';

/** Todo lo que se puede reservar: la agenda de una persona, una sala, una cancha, una máquina. */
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

  /** La sede en la que trabaja este recurso. Se aplica su zona salvo que el recurso fije la suya. */
  @Column({ name: 'location_id', type: 'uuid', nullable: true })
  locationId!: string | null;

  /** La membresía a la que pertenece esta agenda (solo recursos de personal). */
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
