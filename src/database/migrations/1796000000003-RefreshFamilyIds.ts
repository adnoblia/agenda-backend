import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Los ids de familia de los tokens de renovación son cadenas base64url opacas generadas por
 * @nestjs/authentication, no UUID. La columna se declaró uuid por error.
 */
export class RefreshFamilyIds1796000000003 implements MigrationInterface {
  name = 'RefreshFamilyIds1796000000003';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE refresh_tokens DROP CONSTRAINT refresh_tokens_family_id_fkey`,
    );
    await queryRunner.query(
      `ALTER TABLE refresh_token_families ALTER COLUMN family_id TYPE text`,
    );
    await queryRunner.query(
      `ALTER TABLE refresh_tokens ALTER COLUMN family_id TYPE text`,
    );
    await queryRunner.query(`
      ALTER TABLE refresh_tokens ADD CONSTRAINT refresh_tokens_family_id_fkey
        FOREIGN KEY (family_id) REFERENCES refresh_token_families(family_id) ON DELETE CASCADE
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE refresh_tokens DROP CONSTRAINT refresh_tokens_family_id_fkey`,
    );
    await queryRunner.query(
      `ALTER TABLE refresh_token_families ALTER COLUMN family_id TYPE uuid USING family_id::uuid`,
    );
    await queryRunner.query(
      `ALTER TABLE refresh_tokens ALTER COLUMN family_id TYPE uuid USING family_id::uuid`,
    );
    await queryRunner.query(`
      ALTER TABLE refresh_tokens ADD CONSTRAINT refresh_tokens_family_id_fkey
        FOREIGN KEY (family_id) REFERENCES refresh_token_families(family_id) ON DELETE CASCADE
    `);
  }
}
