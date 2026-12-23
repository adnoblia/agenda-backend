/** Verdadero cuando `zone` es un nombre de zona horaria IANA que este entorno conoce (p. ej. America/Santiago). */
export function isValidTimezone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}
