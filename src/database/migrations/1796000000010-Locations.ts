import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Sedes. Un negocio puede tener varias, cada una con su propia zona horaria.
 * Un recurso pertenece a una sede; su zona es la propia si la tiene, si no la de su
 * sede, y si no la del negocio.
 */
export class Locations1796000000010 implements MigrationInterface {
  name = 'Locations1796000000010';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE locations (
        id uuid PRIMARY KEY,
        tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        name text NOT NULL CHECK (length(btrim(name)) > 0),
        timezone text NOT NULL,
        active boolean NOT NULL DEFAULT true,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(`CREATE INDEX locations_tenant_id_idx ON locations (tenant_id)`);
    await queryRunner.query(`ALTER TABLE locations ENABLE ROW LEVEL SECURITY`);
    await queryRunner.query(`ALTER TABLE locations FORCE ROW LEVEL SECURITY`);
    await queryRunner.query(`
      CREATE POLICY tenant_isolation ON locations
        USING (tenant_id = app_tenant_id())
        WITH CHECK (tenant_id = app_tenant_id())
    `);

    await queryRunner.query(`
      ALTER TABLE resources ADD COLUMN location_id uuid REFERENCES locations(id) ON DELETE RESTRICT
    `);
    await queryRunner.query(`CREATE INDEX resources_location_id_idx ON resources (location_id)`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS resources_location_id_idx`);
    await queryRunner.query(`ALTER TABLE resources DROP COLUMN IF EXISTS location_id`);
    await queryRunner.query(`DROP POLICY IF EXISTS tenant_isolation ON locations`);
    await queryRunner.query(`DROP TABLE IF EXISTS locations`);
  }
}
