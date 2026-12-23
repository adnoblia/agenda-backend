import { Column, CreateDateColumn, Entity, PrimaryColumn } from 'typeorm';

/** Un bloque de tiempo laboral en un día de la semana ISO (1 = lunes ... 7 = domingo). */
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

  /** Minutos desde la medianoche local. */
  @Column({ name: 'start_minute', type: 'integer' })
  startMinute!: number;

  @Column({ name: 'end_minute', type: 'integer' })
  endMinute!: number;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;
}
