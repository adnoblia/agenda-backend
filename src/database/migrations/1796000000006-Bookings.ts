import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Reservas y su historial.
 *
 * La garantía contra reservas dobles vive aquí: una restricción EXCLUDE rechaza dos
 * reservas activas cuyos periodos bloqueados (servicio más márgenes) se solapan en el
 * mismo recurso. Dos solicitudes simultáneas no pueden tener éxito ambas, sin importar
 * lo que la aplicación haya verificado un momento antes.
 */
export class Bookings1796000000006 implements MigrationInterface {
  name = 'Bookings1796000000006';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE bookings (
        id uuid PRIMARY KEY,
        tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        resource_id uuid NOT NULL REFERENCES resources(id) ON DELETE RESTRICT,
        service_id uuid NOT NULL REFERENCES services(id) ON DELETE RESTRICT,
        customer_id uuid NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
        status text NOT NULL CHECK (status IN
          ('hold', 'pending', 'confirmed', 'completed', 'cancelled', 'no_show', 'expired')),
        starts_at timestamptz NOT NULL,
        ends_at timestamptz NOT NULL,
        -- The time the resource is occupied: the appointment plus its buffers, [from, to).
        blocked_period tstzrange NOT NULL,
        hold_expires_at timestamptz,
        duration_minutes integer NOT NULL CHECK (duration_minutes > 0),
        price_cents integer NOT NULL CHECK (price_cents >= 0),
        currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
        notes text,
        source text NOT NULL CHECK (source IN ('public', 'staff')),
        created_by uuid REFERENCES users(id) ON DELETE SET NULL,
        cancelled_by uuid REFERENCES users(id) ON DELETE SET NULL,
        cancel_reason text,
        late_cancellation boolean NOT NULL DEFAULT false,
        rescheduled_from_id uuid REFERENCES bookings(id) ON DELETE SET NULL,
        idempotency_key text,
        manage_token_hash text,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT bookings_time_order CHECK (starts_at < ends_at),
        CONSTRAINT bookings_period_covers CHECK (
          lower(blocked_period) <= starts_at AND upper(blocked_period) >= ends_at
        ),
        CONSTRAINT bookings_hold_has_expiry CHECK (status <> 'hold' OR hold_expires_at IS NOT NULL),
        CONSTRAINT bookings_idempotency_key_key UNIQUE (tenant_id, idempotency_key)
      )
    `);

    await queryRunner.query(`
      ALTER TABLE bookings ADD CONSTRAINT bookings_no_overlap
        EXCLUDE USING gist (resource_id WITH =, blocked_period WITH &&)
        WHERE (status IN ('hold', 'pending', 'confirmed'))
    `);
    await queryRunner.query(
      `CREATE INDEX bookings_tenant_starts_idx ON bookings (tenant_id, starts_at)`,
    );
    await queryRunner.query(
      `CREATE INDEX bookings_customer_idx ON bookings (customer_id, status)`,
    );

    // Cada cambio de estado, con quién lo hizo. Solo se agregan filas, como en la auditoría.
    await queryRunner.query(`
      CREATE TABLE booking_events (
        id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        booking_id uuid NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
        actor_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
        action text NOT NULL,
        from_status text,
        to_status text NOT NULL,
        payload jsonb NOT NULL DEFAULT '{}',
        occurred_at timestamptz NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(
      `CREATE INDEX booking_events_booking_idx ON booking_events (booking_id, occurred_at)`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS booking_events`);
    await queryRunner.query(`DROP TABLE IF EXISTS bookings`);
  }
}
