import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Temporary suspension and logical deletion of a business.
 *
 * Nothing is removed from the database. `suspended` is reversible; `deleted`
 * is final for the application (the row, its history and its slug stay).
 */
export class AccountLifecycle1796000000009 implements MigrationInterface {
  name = 'AccountLifecycle1796000000009';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE tenants ADD COLUMN deleted_at timestamptz`);
    await queryRunner.query(`ALTER TABLE tenants DROP CONSTRAINT tenants_status_check`);
    await queryRunner.query(`
      ALTER TABLE tenants ADD CONSTRAINT tenants_status_check
        CHECK (status IN ('active', 'suspended', 'deleted'))
    `);
    await queryRunner.query(`
      ALTER TABLE tenants ADD CONSTRAINT tenants_deleted_at_matches_status
        CHECK ((status = 'deleted') = (deleted_at IS NOT NULL))
    `);

    // Businesses created before this permission existed: give their owner and
    // administrators the new permission, so they keep control of the account.
    await queryRunner.query(`
      UPDATE roles
         SET permissions = permissions || ARRAY['tenant.account.manage']::text[]
       WHERE system_key IN ('owner', 'admin')
         AND NOT ('tenant.account.manage' = ANY (permissions))
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      UPDATE roles SET permissions = array_remove(permissions, 'tenant.account.manage')
    `);
    await queryRunner.query(`ALTER TABLE tenants DROP CONSTRAINT tenants_deleted_at_matches_status`);
    await queryRunner.query(`UPDATE tenants SET status = 'suspended' WHERE status = 'deleted'`);
    await queryRunner.query(`ALTER TABLE tenants DROP CONSTRAINT tenants_status_check`);
    await queryRunner.query(`
      ALTER TABLE tenants ADD CONSTRAINT tenants_status_check
        CHECK (status IN ('active', 'suspended'))
    `);
    await queryRunner.query(`ALTER TABLE tenants DROP COLUMN deleted_at`);
  }
}
