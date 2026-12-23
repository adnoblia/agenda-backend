import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Seguridad a nivel de fila para los datos de los inquilinos. La aplicación se conecta con
 * un rol que no es superusuario y no tiene BYPASSRLS, así que estas políticas son lo que
 * impide que una consulta que olvidó su filtro por `tenant_id` lea las filas de otra
 * empresa.
 *
 * DatabaseContext fija `app.tenant_id` y `app.user_id` por transacción.
 * Si no están fijados, las funciones auxiliares devuelven NULL y las políticas
 * no coinciden con nada.
 */
export class RowLevelSecurity1796000000002 implements MigrationInterface {
  name = 'RowLevelSecurity1796000000002';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE FUNCTION app_tenant_id() RETURNS uuid
        LANGUAGE sql STABLE
        AS $$ SELECT NULLIF(current_setting('app.tenant_id', true), '')::uuid $$
    `);
    await queryRunner.query(`
      CREATE FUNCTION app_user_id() RETURNS uuid
        LANGUAGE sql STABLE
        AS $$ SELECT NULLIF(current_setting('app.user_id', true), '')::uuid $$
    `);

    for (const table of ['tenant_settings', 'roles', 'memberships']) {
      await queryRunner.query(
        `ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY`,
      );
      await queryRunner.query(`ALTER TABLE ${table} FORCE ROW LEVEL SECURITY`);
      await queryRunner.query(`
        CREATE POLICY tenant_isolation ON ${table}
          USING (tenant_id = app_tenant_id())
          WITH CHECK (tenant_id = app_tenant_id())
      `);
    }

    // Un usuario siempre ve sus propias membresías en todos los inquilinos (la página de
    // inicio de sesión las lista antes de elegir un inquilino). Las escrituras siguen limitadas al inquilino.
    await queryRunner.query(`
      CREATE POLICY own_memberships_read ON memberships
        FOR SELECT
        USING (user_id = app_user_id())
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP POLICY IF EXISTS own_memberships_read ON memberships`,
    );
    for (const table of ['memberships', 'roles', 'tenant_settings']) {
      await queryRunner.query(
        `DROP POLICY IF EXISTS tenant_isolation ON ${table}`,
      );
      await queryRunner.query(
        `ALTER TABLE ${table} NO FORCE ROW LEVEL SECURITY`,
      );
      await queryRunner.query(`ALTER TABLE ${table} DISABLE ROW LEVEL SECURITY`);
    }
    await queryRunner.query(`DROP FUNCTION IF EXISTS app_user_id()`);
    await queryRunner.query(`DROP FUNCTION IF EXISTS app_tenant_id()`);
  }
}
