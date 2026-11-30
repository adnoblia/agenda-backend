/** Códigos SQLSTATE de PostgreSQL que la aplicación asigna un respuestas de negocio. */
export const PG_UNIQUE_VIOLATION = '23505';
export const PG_FOREIGN_KEY_VIOLATION = '23503';
export const PG_EXCLUSION_VIOLATION = '23P01';

/**
 * TypeORM envuelve errores del controlador en QueryFailedError que lleva el SQLSTATE
 * bajo `driverError`; algunos controladores también lo copian al error mismo.
 */
export function pgErrorCode(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  const candidate = error as { code?: unknown; driverError?: { code?: unknown } };
  const code = candidate.code ?? candidate.driverError?.code;
  return typeof code === 'string' ? code : undefined;
}

export function isPgError(error: unknown, code: string): boolean {
  return pgErrorCode(error) === code;
}
