import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Identidad, inquilinos, configuración, roles, membresías y almacenamiento de tokens de renovación.
 * La seguridad a nivel de fila se agrega en la siguiente migración.
 */
export class CoreSchema1796000000001 implements MigrationInterface {
  name = 'CoreSchema1796000000001';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE users (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        email citext NOT NULL UNIQUE,
        password_hash text NOT NULL,
        name text NOT NULL CHECK (length(btrim(name)) > 0),
        phone text,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      )
    `);

    await queryRunner.query(`
      CREATE TABLE tenants (
        id uuid PRIMARY KEY,
        slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$'),
        name text NOT NULL CHECK (length(btrim(name)) > 0),
        timezone text NOT NULL,
        locale text NOT NULL DEFAULT 'es-AR',
        currency text NOT NULL DEFAULT 'ARS' CHECK (currency ~ '^[A-Z]{3}$'),
        status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      )
    `);

    await queryRunner.query(`
      CREATE TABLE tenant_settings (
        tenant_id uuid PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
        min_lead_minutes integer NOT NULL DEFAULT 120 CHECK (min_lead_minutes >= 0),
        max_advance_days integer NOT NULL DEFAULT 60 CHECK (max_advance_days BETWEEN 1 AND 365),
        cancel_free_until_hours integer NOT NULL DEFAULT 24 CHECK (cancel_free_until_hours >= 0),
        reschedule_free_until_hours integer NOT NULL DEFAULT 24 CHECK (reschedule_free_until_hours >= 0),
        max_active_bookings_per_customer integer NOT NULL DEFAULT 5 CHECK (max_active_bookings_per_customer >= 1),
        auto_confirm boolean NOT NULL DEFAULT true,
        hold_minutes integer NOT NULL DEFAULT 10 CHECK (hold_minutes BETWEEN 1 AND 60),
        slot_granularity_minutes integer NOT NULL DEFAULT 15
          CHECK (slot_granularity_minutes IN (5, 10, 15, 20, 30, 60)),
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      )
    `);

    // Cada inquilino configura sus roles. Un rol de sistema (con system_key) se
    // precarga al crear el inquilino y no se puede eliminar.
    await queryRunner.query(`
      CREATE TABLE roles (
        id uuid PRIMARY KEY,
        tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        name text NOT NULL CHECK (length(btrim(name)) > 0),
        permissions text[] NOT NULL DEFAULT '{}',
        system_key text,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT roles_tenant_name_key UNIQUE (tenant_id, name),
        CONSTRAINT roles_tenant_system_key_key UNIQUE (tenant_id, system_key)
      )
    `);

    await queryRunner.query(`
      CREATE TABLE memberships (
        id uuid PRIMARY KEY,
        tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        role_id uuid NOT NULL REFERENCES roles(id) ON DELETE RESTRICT,
        job_title text,
        status text NOT NULL DEFAULT 'invited'
          CHECK (status IN ('invited', 'active', 'disabled')),
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT memberships_tenant_user_key UNIQUE (tenant_id, user_id)
      )
    `);
    await queryRunner.query(
      `CREATE INDEX memberships_user_id_idx ON memberships (user_id)`,
    );

    // Tokens de renovación: cada rotación queda en la familia del inicio de sesión
    // original, así un token reutilizado puede revocar toda la familia.
    await queryRunner.query(`
      CREATE TABLE refresh_token_families (
        family_id uuid PRIMARY KEY,
        user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        revoked_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(
      `CREATE INDEX refresh_token_families_user_id_idx ON refresh_token_families (user_id)`,
    );

    await queryRunner.query(`
      CREATE TABLE refresh_tokens (
        id text PRIMARY KEY,
        family_id uuid NOT NULL REFERENCES refresh_token_families(family_id) ON DELETE CASCADE,
        user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        created_at timestamptz NOT NULL,
        expires_at timestamptz NOT NULL,
        family_expires_at timestamptz NOT NULL,
        used_at timestamptz,
        claims jsonb
      )
    `);
    await queryRunner.query(
      `CREATE INDEX refresh_tokens_family_id_idx ON refresh_tokens (family_id)`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS refresh_tokens`);
    await queryRunner.query(`DROP TABLE IF EXISTS refresh_token_families`);
    await queryRunner.query(`DROP TABLE IF EXISTS memberships`);
    await queryRunner.query(`DROP TABLE IF EXISTS roles`);
    await queryRunner.query(`DROP TABLE IF EXISTS tenant_settings`);
    await queryRunner.query(`DROP TABLE IF EXISTS tenants`);
    await queryRunner.query(`DROP TABLE IF EXISTS users`);
  }
}
