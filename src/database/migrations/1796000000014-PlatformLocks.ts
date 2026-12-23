import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Bloqueos de la plataforma. Un usuario deshabilitado no puede entrar ni usar la app;
 * una sede suspendida saca de servicio a sus empleados y a sus recursos en la página pública.
 * Solo el administrador de la plataforma los aplica (ver platform-admin).
 */
export class PlatformLocks1796000000014 implements MigrationInterface {
  name = 'PlatformLocks1796000000014';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE users ADD COLUMN disabled_at timestamptz NULL`);
    await queryRunner.query(`ALTER TABLE locations ADD COLUMN suspended_at timestamptz NULL`);
    // Suspender, reactivar y eliminar negocios pasa a ser del administrador de la plataforma.
    await queryRunner.query(
      `UPDATE roles SET permissions = array_remove(permissions, 'tenant.account.manage') WHERE 'tenant.account.manage' = ANY (permissions)`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE locations DROP COLUMN IF EXISTS suspended_at`);
    await queryRunner.query(`ALTER TABLE users DROP COLUMN IF EXISTS disabled_at`);
  }
}
