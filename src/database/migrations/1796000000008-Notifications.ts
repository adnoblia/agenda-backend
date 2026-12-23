import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Outbox y registro de notificaciones, más un contexto de "sistema" para los procesos en segundo plano.
 *
 * Los procesos leen y escriben sobre varios negocios (el relay del outbox, el barredor de
 * retenciones, el conciliador de recordatorios). Se ejecutan con app.system = 'on'. Las
 * solicitudes web nunca lo fijan, así que para ellas las políticas por inquilino se comportan
 * exactamente igual que antes.
 */
export class Notifications1796000000008 implements MigrationInterface {
  name = 'Notifications1796000000008';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE FUNCTION app_system() RETURNS boolean
        LANGUAGE sql STABLE
        AS $$ SELECT coalesce(current_setting('app.system', true), '') = 'on' $$
    `);

    // Los procesos en segundo plano pueden actuar sobre las reservas de cualquier inquilino; las solicitudes web, sobre las suyas.
    await queryRunner.query(`DROP POLICY tenant_isolation ON bookings`);
    await queryRunner.query(`
      CREATE POLICY tenant_isolation ON bookings
        USING (tenant_id = app_tenant_id() OR app_system())
        WITH CHECK (tenant_id = app_tenant_id() OR app_system())
    `);
    await queryRunner.query(`DROP POLICY booking_events_append ON booking_events`);
    await queryRunner.query(`
      CREATE POLICY booking_events_append ON booking_events FOR INSERT
        WITH CHECK (tenant_id = app_tenant_id() OR app_system())
    `);

    // Se escribe en la misma transacción que el cambio que anuncia; después se retransmite a la cola.
    await queryRunner.query(`
      CREATE TABLE outbox_messages (
        id uuid PRIMARY KEY,
        tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        type text NOT NULL CHECK (type IN
          ('booking.confirmed', 'booking.requested', 'booking.rescheduled', 'booking.cancelled')),
        booking_id uuid NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
        payload jsonb NOT NULL,
        status text NOT NULL DEFAULT 'pending'
          CHECK (status IN ('pending', 'queued', 'sent', 'skipped', 'failed')),
        attempts integer NOT NULL DEFAULT 0,
        last_error text,
        created_at timestamptz NOT NULL DEFAULT now(),
        processed_at timestamptz
      )
    `);
    await queryRunner.query(
      `CREATE INDEX outbox_messages_pending_idx ON outbox_messages (created_at) WHERE status = 'pending'`,
    );
    await queryRunner.query(`ALTER TABLE outbox_messages ENABLE ROW LEVEL SECURITY`);
    await queryRunner.query(`ALTER TABLE outbox_messages FORCE ROW LEVEL SECURITY`);
    await queryRunner.query(`
      CREATE POLICY tenant_isolation ON outbox_messages
        USING (tenant_id = app_tenant_id() OR app_system())
        WITH CHECK (tenant_id = app_tenant_id() OR app_system())
    `);

    // Una fila por mensaje enviado, con una clave para que una tarea reintentada nunca envíe dos veces.
    await queryRunner.query(`
      CREATE TABLE notifications (
        id uuid PRIMARY KEY,
        tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        booking_id uuid REFERENCES bookings(id) ON DELETE SET NULL,
        kind text NOT NULL,
        dedupe_key text NOT NULL,
        channel text NOT NULL DEFAULT 'email',
        recipient text NOT NULL,
        status text NOT NULL CHECK (status IN ('sending', 'sent', 'failed')),
        provider_message_id text,
        attempts integer NOT NULL DEFAULT 1,
        last_error text,
        created_at timestamptz NOT NULL DEFAULT now(),
        sent_at timestamptz,
        CONSTRAINT notifications_dedupe_key_key UNIQUE (tenant_id, dedupe_key)
      )
    `);
    await queryRunner.query(`ALTER TABLE notifications ENABLE ROW LEVEL SECURITY`);
    await queryRunner.query(`ALTER TABLE notifications FORCE ROW LEVEL SECURITY`);
    await queryRunner.query(`
      CREATE POLICY tenant_isolation ON notifications
        USING (tenant_id = app_tenant_id())
        WITH CHECK (tenant_id = app_tenant_id())
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS notifications`);
    await queryRunner.query(`DROP TABLE IF EXISTS outbox_messages`);
    await queryRunner.query(`DROP POLICY IF EXISTS booking_events_append ON booking_events`);
    await queryRunner.query(`
      CREATE POLICY booking_events_append ON booking_events FOR INSERT
        WITH CHECK (tenant_id = app_tenant_id())
    `);
    await queryRunner.query(`DROP POLICY IF EXISTS tenant_isolation ON bookings`);
    await queryRunner.query(`
      CREATE POLICY tenant_isolation ON bookings
        USING (tenant_id = app_tenant_id())
        WITH CHECK (tenant_id = app_tenant_id())
    `);
    await queryRunner.query(`DROP FUNCTION IF EXISTS app_system()`);
  }
}
