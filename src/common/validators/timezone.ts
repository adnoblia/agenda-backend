/** True when `zone` is an IANA time zone name this runtime knows (e.g. America/Santiago). */
export function isValidTimezone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}
