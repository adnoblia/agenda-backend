import { Column, CreateDateColumn, Entity, PrimaryColumn } from 'typeorm';

/** One block of working time on one ISO weekday (1 = Monday ... 7 = Sunday). */
@Entity({ name: 'working_hours' })
export class WorkingHours {
  @PrimaryColumn({ type: 'uuid' })
  id!: string;

  @Column({ name: 'tenant_id', type: 'uuid' })
  tenantId!: string;

  @Column({ name: 'resource_id', type: 'uuid' })
  resourceId!: string;

  @Column({ type: 'smallint' })
  weekday!: number;

  /** Minutes since local midnight. */
  @Column({ name: 'start_minute', type: 'integer' })
  startMinute!: number;

  @Column({ name: 'end_minute', type: 'integer' })
  endMinute!: number;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;
}
