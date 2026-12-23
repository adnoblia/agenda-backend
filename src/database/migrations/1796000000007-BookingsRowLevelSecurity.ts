import type { MigrationInterface, QueryRunner } from 'typeorm';

/** Aislamiento por inquilino para las reservas, y un historial de eventos de solo inserción. */
export class BookingsRowLevelSecurity1796000000007 implements MigrationInterface {
  name = 'BookingsRowLevelSecurity1796000000007';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE bookings ENABLE ROW LEVEL SECURITY`);
    await queryRunner.query(`ALTER TABLE bookings FORCE ROW LEVEL SECURITY`);
    await queryRunner.query(`
      CREATE POLICY tenant_isolation ON bookings
        USING (tenant_id = app_tenant_id())
        WITH CHECK (tenant_id = app_tenant_id())
    `);

    await queryRunner.query(`ALTER TABLE booking_events ENABLE ROW LEVEL SECURITY`);
    await queryRunner.query(`ALTER TABLE booking_events FORCE ROW LEVEL SECURITY`);
    await queryRunner.query(`
      CREATE POLICY booking_events_read ON booking_events FOR SELECT
        USING (tenant_id = app_tenant_id())
    `);
    await queryRunner.query(`
      CREATE POLICY booking_events_append ON booking_events FOR INSERT
        WITH CHECK (tenant_id = app_tenant_id())
    `);
    await queryRunner.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'agenda_app') THEN
          REVOKE UPDATE, DELETE, TRUNCATE ON booking_events FROM agenda_app;
        END IF;
      END $$
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP POLICY IF EXISTS booking_events_append ON booking_events`);
    await queryRunner.query(`DROP POLICY IF EXISTS booking_events_read ON booking_events`);
    await queryRunner.query(`ALTER TABLE booking_events NO FORCE ROW LEVEL SECURITY`);
    await queryRunner.query(`ALTER TABLE booking_events DISABLE ROW LEVEL SECURITY`);
    await queryRunner.query(`DROP POLICY IF EXISTS tenant_isolation ON bookings`);
    await queryRunner.query(`ALTER TABLE bookings NO FORCE ROW LEVEL SECURITY`);
    await queryRunner.query(`ALTER TABLE bookings DISABLE ROW LEVEL SECURITY`);
  }
}
