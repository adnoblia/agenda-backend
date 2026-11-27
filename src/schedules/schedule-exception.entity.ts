import { Column, CreateDateColumn, Entity, PrimaryColumn } from 'typeorm';

export type ScheduleExceptionKind = 'vacation' | 'holiday' | 'block' | 'extra_hours';

/** Time away from, or outside of, the usual hours. A null resource applies to the whole business. */
@Entity({ name: 'schedule_exceptions' })
export class ScheduleException {
  @PrimaryColumn({ type: 'uuid' })
  id!: string;

  @Column({ name: 'tenant_id', type: 'uuid' })
  tenantId!: string;

  @Column({ name: 'resource_id', type: 'uuid', nullable: true })
  resourceId!: string | null;

  @Column({ type: 'text' })
  kind!: ScheduleExceptionKind;

  @Column({ name: 'starts_at', type: 'timestamptz' })
  startsAt!: Date;

  @Column({ name: 'ends_at', type: 'timestamptz' })
  endsAt!: Date;

  @Column({ type: 'text', nullable: true })
  reason!: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;
}
