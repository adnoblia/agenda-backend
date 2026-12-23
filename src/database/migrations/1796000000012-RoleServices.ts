import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Roles como puestos. Los roles de permisos Admin, Profesional y Recepción desaparecen:
 * sus miembros pasan al rol "Empleado" (solo ven su agenda). Cada rol puede listar los
 * servicios que hace quien lo tiene (`role_services`). Los roles que creó el propietario
 * conservan solo los permisos que ahora se pueden asignar.
 */
export class RoleServices1796000000012 implements MigrationInterface {
  name = 'RoleServices1796000000012';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE role_services (
        role_id uuid NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
        service_id uuid NOT NULL REFERENCES services(id) ON DELETE CASCADE,
        tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        PRIMARY KEY (role_id, service_id)
      )
    `);
    await queryRunner.query(`CREATE INDEX role_services_service_id_idx ON role_services (service_id)`);
    await queryRunner.query(`ALTER TABLE role_services ENABLE ROW LEVEL SECURITY`);
    await queryRunner.query(`ALTER TABLE role_services FORCE ROW LEVEL SECURITY`);
    await queryRunner.query(`
      CREATE POLICY tenant_isolation ON role_services
        USING (tenant_id = app_tenant_id())
        WITH CHECK (tenant_id = app_tenant_id())
    `);

    // El propietario puede además dar la confirmación de reservas a un puesto.
    await queryRunner.query(`
      UPDATE roles
         SET permissions = array_append(permissions, 'bookings.confirm.own')
       WHERE system_key = 'owner' AND NOT ('bookings.confirm.own' = ANY(permissions))
    `);

    // Rol "Empleado" en cada negocio existente (el nombre cambia si el propietario ya usó "Empleado").
    await queryRunner.query(`
      INSERT INTO roles (id, tenant_id, name, permissions, system_key)
      SELECT gen_random_uuid(), t.id,
             CASE WHEN EXISTS (SELECT 1 FROM roles r WHERE r.tenant_id = t.id AND r.name = 'Empleado')
                  THEN 'Empleado (básico)' ELSE 'Empleado' END,
             ARRAY['bookings.read.own'], 'employee'
        FROM tenants t
    `);

    // Quien tenía un rol de permisos antiguo pasa a Empleado.
    await queryRunner.query(`
      UPDATE memberships m
         SET role_id = e.id
        FROM roles old
        JOIN roles e ON e.tenant_id = old.tenant_id AND e.system_key = 'employee'
       WHERE m.role_id = old.id
         AND old.system_key IN ('admin', 'professional', 'reception')
    `);
    await queryRunner.query(`
      DELETE FROM roles WHERE system_key IN ('admin', 'professional', 'reception')
    `);

    // Los roles personalizados solo conservan permisos asignables.
    await queryRunner.query(`
      UPDATE roles
         SET permissions = ARRAY(
           SELECT p FROM unnest(permissions) AS p
            WHERE p IN ('bookings.read.own', 'bookings.confirm.own'))
       WHERE system_key IS NULL
    `);
  }

  /** Solo deshace la estructura: los miembros reasignados a "Empleado" no vuelven a sus roles antiguos. */
  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS role_services`);
  }
}
