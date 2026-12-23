import type { JobsOptions } from 'bullmq';

export const NOTIFICATIONS_QUEUE = 'notifications';
export const SEND_EMAIL_JOB = 'send-email';
export const SEND_REMINDER_JOB = 'send-reminder';
export const SEND_WHATSAPP_REMINDER_JOB = 'send-whatsapp-reminder';

/**
 * Nombres de las plantillas de mensajes de WhatsApp, tal como se aprobaron en el panel de Meta.
 * Cada cuerpo recibe cinco variables, en este orden: nombre del cliente, nombre del negocio,
 * servicio, recurso (con quién) y la fecha y hora.
 */
export const WHATSAPP_TEMPLATES = {
  confirmed: 'booking_confirmed',
  requested: 'booking_requested',
  /** Variables: las cinco habituales, y después monto, titular, cuenta, alias y WhatsApp del negocio. */
  paymentRequested: 'booking_payment_requested',
  cancelled: 'booking_cancelled',
  rescheduled: 'booking_rescheduled',
  reminder: 'booking_reminder',
} as const;

/** Cuánto antes de una cita sale cada recordatorio, en minutos. */
export const REMINDER_OFFSETS_MINUTES = [24 * 60, 60] as const;

/** Reintentos con esperas crecientes: un servidor de correo inestable tiene varias oportunidades y luego la tarea se marca como fallida. */
export const EMAIL_JOB_OPTIONS: JobsOptions = {
  attempts: 5,
  backoff: { type: 'exponential', delay: 5_000 },
  removeOnComplete: { count: 1_000 },
  removeOnFail: { count: 5_000 },
};

/**
 * El id de la tarea de un recordatorio se deriva de la reserva, así programarlo dos veces
 * no tiene efecto y cancelarlo es una búsqueda por id.
 */
export function reminderJobId(bookingId: string, offsetMinutes: number): string {
  return `reminder:${bookingId}:${offsetMinutes}`;
}

/**
 * El recordatorio de WhatsApp de una reserva tiene su propia tarea, que se cancela junto con las de correo.
 * BullMQ rechaza un id personalizado con dos puntos salvo que tenga exactamente tres partes; de ahí el guion.
 */
export function whatsappReminderJobId(bookingId: string): string {
  return `whatsapp-reminder-${bookingId}`;
}

/** Claves de bloqueo consultivo de Postgres: cada tarea periódica la ejecuta una sola instancia a la vez. */
export const LOCKS = {
  relay: 7_001,
  sweeper: 7_002,
  reconciler: 7_003,
} as const;
