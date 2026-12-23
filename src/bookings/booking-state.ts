/**
 * El ciclo de vida de una reserva. Puro: sin base de datos ni reloj, así las reglas
 * se pueden leer y probar por separado.
 *
 *   hold ──► pending ──► confirmed ──► completed
 *     │         │             ├──────► no_show
 *     │         │             │
 *     └─► expired      cualquier estado abierto ──► cancelled
 *   (una retención que sobrevive a su temporizador pasa a expired)
 */
export const BOOKING_STATUSES = [
  'hold',
  'pending',
  'confirmed',
  'completed',
  'cancelled',
  'no_show',
  'expired',
] as const;

export type BookingStatus = (typeof BOOKING_STATUSES)[number];

/** Estados que ocupan el recurso. La restricción de la base de datos usa el mismo conjunto. */
export const OCCUPYING_STATUSES: readonly BookingStatus[] = ['hold', 'pending', 'confirmed'];

const TRANSITIONS: Record<BookingStatus, readonly BookingStatus[]> = {
  hold: ['pending', 'confirmed', 'cancelled', 'expired'],
  pending: ['confirmed', 'cancelled'],
  confirmed: ['completed', 'no_show', 'cancelled'],
  completed: [],
  cancelled: [],
  no_show: [],
  expired: [],
};

export function canTransition(from: BookingStatus, to: BookingStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

export function occupies(status: BookingStatus): boolean {
  return OCCUPYING_STATUSES.includes(status);
}

/** Una retención guarda su horario solo hasta que vence su temporizador. */
export function holdIsLive(status: BookingStatus, holdExpiresAt: Date | null, now: Date): boolean {
  if (status !== 'hold') return occupies(status);
  return holdExpiresAt !== null && holdExpiresAt.getTime() > now.getTime();
}
