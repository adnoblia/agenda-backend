import { Injectable } from '@nestjs/common';
import { AuthenticationStorage, type RefreshTokenRecord, type RefreshTokenStore } from '@nestjs/authentication';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';

/**
 * Tokens de renovación en PostgreSQL, para que las sesiones sobrevivan a los reinicios y
 * funcionen entre instancias. Se registra en AuthenticationStorage al construirse, antes de
 * que la verificación de producción del módulo busque un almacén persistente.
 *
 * El paquete exige que `markRefreshTokenUsed` sea una sola escritura condicional:
 * eso es lo que permite detectar un token robado durante renovaciones simultáneas.
 */
@Injectable()
export class RefreshTokenPgStore implements RefreshTokenStore {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    storage: AuthenticationStorage,
  ) {
    storage.registerSource({ refreshTokens: this });
  }

  async getRefreshToken(id: string): Promise<RefreshTokenRecord | undefined> {
    const rows = await this.dataSource.query(
      `SELECT id, family_id, user_id, created_at, expires_at, family_expires_at,
              used_at, claims
         FROM refresh_tokens WHERE id = $1`,
      [id],
    );
    const row = rows[0];
    if (!row) return undefined;
    return {
      id: row.id,
      familyId: row.family_id,
      userId: row.user_id,
      createdAt: row.created_at,
      expiresAt: row.expires_at,
      familyExpiresAt: row.family_expires_at,
      ...(row.used_at && { usedAt: row.used_at }),
      ...(row.claims && { claims: row.claims }),
    };
  }

  async saveRefreshToken(record: RefreshTokenRecord): Promise<void> {
    await this.dataSource.transaction(async (manager) => {
      await manager.query(
        `INSERT INTO refresh_token_families (family_id, user_id)
         VALUES ($1, $2) ON CONFLICT (family_id) DO NOTHING`,
        [record.familyId, record.userId],
      );
      await manager.query(
        `INSERT INTO refresh_tokens
           (id, family_id, user_id, created_at, expires_at, family_expires_at, claims)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          record.id,
          record.familyId,
          record.userId,
          record.createdAt,
          record.expiresAt,
          record.familyExpiresAt,
          record.claims ? JSON.stringify(record.claims) : null,
        ],
      );
    });
  }

  async markRefreshTokenUsed(id: string, at: Date): Promise<boolean> {
    // En un UPDATE, el driver devuelve [filas, cantidadFilas], así que las filas vienen primero.
    const [rows] = (await this.dataSource.query(
      `UPDATE refresh_tokens SET used_at = $2
        WHERE id = $1 AND used_at IS NULL
        RETURNING id`,
      [id, at],
    )) as [Array<{ id: string }>, number];
    return rows.length === 1;
  }

  async revokeRefreshTokenFamily(familyId: string): Promise<void> {
    await this.dataSource.query(
      `UPDATE refresh_token_families SET revoked_at = now()
        WHERE family_id = $1 AND revoked_at IS NULL`,
      [familyId],
    );
  }

  async isRefreshTokenFamilyRevoked(familyId: string): Promise<boolean> {
    const rows = await this.dataSource.query(
      `SELECT revoked_at FROM refresh_token_families WHERE family_id = $1`,
      [familyId],
    );
    return rows[0]?.revoked_at != null;
  }

  async revokeUserRefreshTokens(userId: string): Promise<void> {
    await this.dataSource.query(
      `UPDATE refresh_token_families SET revoked_at = now()
        WHERE user_id = $1 AND revoked_at IS NULL`,
      [userId],
    );
  }
}
