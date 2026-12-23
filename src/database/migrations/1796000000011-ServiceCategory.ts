import type { MigrationInterface, QueryRunner } from 'typeorm';

/** Categoría de un servicio ("Cabello", "Uñas"): texto libre, opcional. La página pública agrupa por ella. */
export class ServiceCategory1796000000011 implements MigrationInterface {
  name = 'ServiceCategory1796000000011';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE services
        ADD COLUMN category text NULL
        CHECK (category IS NULL OR length(btrim(category)) BETWEEN 1 AND 60)
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE services DROP COLUMN IF EXISTS category`);
  }
}
