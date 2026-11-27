import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Extensions the schema depends on:
 * - citext: case-insensitive emails.
 * - btree_gist: lets an EXCLUDE constraint combine `=` on a uuid with `&&`
 *   on a time range, which is how double bookings are blocked in the database.
 * - pgcrypto: gen_random_uuid() for primary keys.
 */
export class InitExtensions1796000000000 implements MigrationInterface {
  name = 'InitExtensions1796000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE EXTENSION IF NOT EXISTS citext`);
    await queryRunner.query(`CREATE EXTENSION IF NOT EXISTS btree_gist`);
    await queryRunner.query(`CREATE EXTENSION IF NOT EXISTS pgcrypto`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP EXTENSION IF EXISTS pgcrypto`);
    await queryRunner.query(`DROP EXTENSION IF EXISTS btree_gist`);
    await queryRunner.query(`DROP EXTENSION IF EXISTS citext`);
  }
}
