import { Column, Entity, PrimaryColumn } from 'typeorm';

/** Qué servicios hace quien tiene un puesto. Al cambiarla se sincronizan los recursos de sus empleados. */
@Entity({ name: 'role_services' })
export class RoleService {
  @PrimaryColumn({ name: 'role_id', type: 'uuid' })
  roleId!: string;

  @PrimaryColumn({ name: 'service_id', type: 'uuid' })
  serviceId!: string;

  @Column({ name: 'tenant_id', type: 'uuid' })
  tenantId!: string;
}
