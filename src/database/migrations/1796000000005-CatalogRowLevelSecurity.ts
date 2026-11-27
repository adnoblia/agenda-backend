import type { MigrationInterface, QueryRunner } from 'typeorm';

/** Tenant isolation for the Phase 2 tables, and an append-only audit trail. */
export class CatalogRowLevelSecurity1796000000005 implements MigrationInterface {
  name = 'CatalogRowLevelSecurity1796000000005';

  public async up(queryRunner: QueryRunner): Promise<void> {
    for (const table of [
      'resources',
      'services',
      'resource_services',
      'working_hours',
      'schedule_exceptions',
      'customers',
    ]) {
      await queryRunner.query(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY`);
      await queryRunner.query(`ALTER TABLE ${table} FORCE ROW LEVEL SECURITY`);
      await queryRunner.query(`
        CREATE POLICY tenant_isolation ON ${table}
          USING (tenant_id = app_tenant_id())
          WITH CHECK (tenant_id = app_tenant_id())
      `);
    }

    await queryRunner.query(`ALTER TABLE audit_log ENABLE ROW LEVEL SECURITY`);
    await queryRunner.query(`ALTER TABLE audit_log FORCE ROW LEVEL SECURITY`);
    await queryRunner.query(`
      CREATE POLICY audit_read ON audit_log FOR SELECT
        USING (tenant_id = app_tenant_id())
    `);
    await queryRunner.query(`
      CREATE POLICY audit_append ON audit_log FOR INSERT
        WITH CHECK (tenant_id = app_tenant_id())
    `);
    // No policy allows UPDATE or DELETE, and the application role may not
    // use them either, so recorded history cannot be rewritten.
    await queryRunner.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'agenda_app') THEN
          REVOKE UPDATE, DELETE, TRUNCATE ON audit_log FROM agenda_app;
        END IF;
      END $$
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP POLICY IF EXISTS audit_append ON audit_log`);
    await queryRunner.query(`DROP POLICY IF EXISTS audit_read ON audit_log`);
    await queryRunner.query(`ALTER TABLE audit_log NO FORCE ROW LEVEL SECURITY`);
    await queryRunner.query(`ALTER TABLE audit_log DISABLE ROW LEVEL SECURITY`);
    for (const table of [
      'customers',
      'schedule_exceptions',
      'working_hours',
      'resource_services',
      'services',
      'resources',
    ]) {
      await queryRunner.query(`DROP POLICY IF EXISTS tenant_isolation ON ${table}`);
      await queryRunner.query(`ALTER TABLE ${table} NO FORCE ROW LEVEL SECURITY`);
      await queryRunner.query(`ALTER TABLE ${table} DISABLE ROW LEVEL SECURITY`);
    }
  }
}
