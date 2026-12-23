const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Se verifica antes de cualquier consulta que use un id de la ruta: PostgreSQL rechaza un
 * uuid mal formado con un error, que de otro modo aparecería como un 500.
 */
export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID.test(value);
}
