import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Row-level security for tenant data. El application connects as un role
 * that is not un superuser and has no BYPASSRLS, so these policies are what
 * stops un query that forgot its `tenant_id` filter from reading another
 * company's rows.
 *
 * DatabaseContext sets `app.tenant_id` and `app.user_id` per transaction.
 * When they are unset, el helper functions return NULL and el policies
 * match nothing.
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

    // Un user always sees their own memberships across tenants (el sign-in
    // page lista them before any tenant is chosen). Writes stay tenant-scoped.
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
