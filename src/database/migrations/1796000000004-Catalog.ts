import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Recursos reservables (una persona, una sala, una cancha), servicios, qué recurso ofrece
 * qué servicio, horario laboral semanal, excepciones de horario, clientes y la
 * auditoría. Todo limitado al inquilino; la RLS se aplica en la siguiente migración.
 */
export class Catalog1796000000004 implements MigrationInterface {
  name = 'Catalog1796000000004';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE resources (
        id uuid PRIMARY KEY,
        tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        type text NOT NULL CHECK (type IN ('staff', 'room', 'court', 'equipment')),
        name text NOT NULL CHECK (length(btrim(name)) > 0),
        membership_id uuid REFERENCES memberships(id) ON DELETE RESTRICT,
        accepts_bookings boolean NOT NULL DEFAULT true,
        active boolean NOT NULL DEFAULT true,
        timezone text,
        color text CHECK (color IS NULL OR color ~ '^#[0-9A-Fa-f]{6}$'),
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT resources_membership_key UNIQUE (membership_id),
        CONSTRAINT resources_staff_needs_membership
          CHECK (type <> 'staff' OR membership_id IS NOT NULL)
      )
    `);
    await queryRunner.query(
      `CREATE INDEX resources_tenant_id_idx ON resources (tenant_id)`,
    );

    await queryRunner.query(`
      CREATE TABLE services (
        id uuid PRIMARY KEY,
        tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        name text NOT NULL CHECK (length(btrim(name)) > 0),
        duration_minutes integer NOT NULL CHECK (duration_minutes BETWEEN 5 AND 1440),
        price_cents integer NOT NULL DEFAULT 0 CHECK (price_cents >= 0),
        currency text NOT NULL DEFAULT 'ARS' CHECK (currency ~ '^[A-Z]{3}$'),
        buffer_before_minutes integer NOT NULL DEFAULT 0 CHECK (buffer_before_minutes BETWEEN 0 AND 240),
        buffer_after_minutes integer NOT NULL DEFAULT 0 CHECK (buffer_after_minutes BETWEEN 0 AND 240),
        active boolean NOT NULL DEFAULT true,
        requires_payment boolean NOT NULL DEFAULT false,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(
      `CREATE INDEX services_tenant_id_idx ON services (tenant_id)`,
    );

    // Un recurso ofrece un servicio, opcionalmente con su propia duración o precio.
    await queryRunner.query(`
      CREATE TABLE resource_services (
        tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        resource_id uuid NOT NULL REFERENCES resources(id) ON DELETE CASCADE,
        service_id uuid NOT NULL REFERENCES services(id) ON DELETE CASCADE,
        duration_override_minutes integer
          CHECK (duration_override_minutes IS NULL OR duration_override_minutes BETWEEN 5 AND 1440),
        price_override_cents integer CHECK (price_override_cents IS NULL OR price_override_cents >= 0),
        PRIMARY KEY (resource_id, service_id)
      )
    `);

    // Minutos desde la medianoche local. La zona horaria del recurso (o la del inquilino)
    // les da sentido, así un inicio a las 9:00 sigue siendo a las 9:00 con los cambios de horario.
    // La restricción de exclusión hace imposible que se solapen horarios en un mismo día.
    await queryRunner.query(`
      CREATE TABLE working_hours (
        id uuid PRIMARY KEY,
        tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        resource_id uuid NOT NULL REFERENCES resources(id) ON DELETE CASCADE,
        weekday smallint NOT NULL CHECK (weekday BETWEEN 1 AND 7),
        start_minute integer NOT NULL CHECK (start_minute BETWEEN 0 AND 1439),
        end_minute integer NOT NULL CHECK (end_minute BETWEEN 1 AND 1440),
        created_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT working_hours_order CHECK (start_minute < end_minute),
        CONSTRAINT working_hours_no_overlap EXCLUDE USING gist (
          resource_id WITH =,
          weekday WITH =,
          int4range(start_minute, end_minute) WITH &&
        )
      )
    `);

    // Vacaciones, feriados y bloqueos puntuales (resource_id NULL = todo el
    // negocio) y extra_hours, que abren tiempo fuera del horario habitual.
    await queryRunner.query(`
      CREATE TABLE schedule_exceptions (
        id uuid PRIMARY KEY,
        tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        resource_id uuid REFERENCES resources(id) ON DELETE CASCADE,
        kind text NOT NULL CHECK (kind IN ('vacation', 'holiday', 'block', 'extra_hours')),
        starts_at timestamptz NOT NULL,
        ends_at timestamptz NOT NULL,
        reason text,
        created_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT schedule_exceptions_order CHECK (starts_at < ends_at)
      )
    `);
    await queryRunner.query(
      `CREATE INDEX schedule_exceptions_tenant_resource_idx ON schedule_exceptions (tenant_id, resource_id, starts_at)`,
    );

    await queryRunner.query(`
      CREATE TABLE customers (
        id uuid PRIMARY KEY,
        tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        user_id uuid REFERENCES users(id) ON DELETE SET NULL,
        name text NOT NULL CHECK (length(btrim(name)) > 0),
        email citext,
        phone text,
        notes text,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT customers_tenant_email_key UNIQUE (tenant_id, email)
      )
    `);

    // Solo se agregan filas: el rol de la aplicación puede insertar y leer, nunca cambiar el historial.
    await queryRunner.query(`
      CREATE TABLE audit_log (
        id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        actor_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
        entity text NOT NULL,
        entity_id text NOT NULL,
        action text NOT NULL CHECK (action IN ('create', 'update', 'delete')),
        diff jsonb,
        occurred_at timestamptz NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(
      `CREATE INDEX audit_log_tenant_occurred_idx ON audit_log (tenant_id, occurred_at)`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    for (const table of [
      'audit_log',
      'customers',
      'schedule_exceptions',
      'working_hours',
      'resource_services',
      'services',
      'resources',
    ]) {
      await queryRunner.query(`DROP TABLE IF EXISTS ${table}`);
    }
  }
}
