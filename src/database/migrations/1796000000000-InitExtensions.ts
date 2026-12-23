import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Extensiones de las que depende el esquema:
 * - citext: correos sin distinguir mayúsculas y minúsculas.
 * - btree_gist: permite que una restricción EXCLUDE combine `=` sobre un uuid con `&&`
 *   sobre un rango de tiempo, que es como se bloquean las reservas dobles en la base de datos.
 * - pgcrypto: gen_random_uuid() para las claves primarias.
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
