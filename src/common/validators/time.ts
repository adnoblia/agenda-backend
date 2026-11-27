const HH_MM = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** "09:30" -> 570. "24:00" is accepted as the end of the day only. */
export function toMinutes(value: string): number {
  if (value === '24:00') return 1440;
  const match = HH_MM.exec(value);
  if (!match) throw new Error(`Invalid time: ${value}`);
  return Number(match[1]) * 60 + Number(match[2]);
}

export function isClockTime(value: string): boolean {
  return value === '24:00' || HH_MM.test(value);
}

/** 570 -> "09:30" (for responses). */
export function toClockTime(minutes: number): string {
  const h = Math.floor(minutes / 60)
    .toString()
    .padStart(2, '0');
  const m = (minutes % 60).toString().padStart(2, '0');
  return `${h}:${m}`;
}
