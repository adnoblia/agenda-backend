import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Outbox and notification trail, plus a "system" context for background workers.
 *
 * Workers read and write across businesses (the outbox relay, the hold sweeper,
 * the reminder reconciler). They run with app.system = 'on'. Web requests never
 * set it, so for them the tenant policies behave exactly as before.
 */
export class Notifications1796000000008 implements MigrationInterface {
  name = 'Notifications1796000000008';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE FUNCTION app_system() RETURNS boolean
        LANGUAGE sql STABLE
        AS $$ SELECT coalesce(current_setting('app.system', true), '') = 'on' $$
    `);

    // Background workers may act on any tenant's bookings; web requests may act on their own.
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

    // Written in the same transaction as the change it announces; relayed to the queue afterwards.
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

    // One row per message sent, keyed so a retried job never sends twice.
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
