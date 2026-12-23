import { z } from 'zod';
import { normalizarTelefonoWhatsApp } from '../common/validators/phone.js';

const email = z.email().max(254).transform((value) => value.trim().toLowerCase());

/**
 * Las reservas se confirman y se recuerdan en WhatsApp. El número se almacena en forma E.164.
 * Si es obligatorio lo decide el negocio (ver BookingsService: PHONE_REQUIRED); aquí solo se valida el formato.
 */
const telefonoWhatsApp = z
  .string()
  .trim()
  .transform((value, ctx) => {
    if (value === '') return undefined;
    const normalizado = normalizarTelefonoWhatsApp(value);
    if (normalizado) return normalizado;
    ctx.addIssue({
      code: 'custom',
      message: 'Dame un número de WhatsApp con código de país, p.ej. +54 11 5555-0100',
    });
    return z.NEVER;
  });

export const customerDetailsSchema = z.strictObject({
  name: z.string().trim().min(1).max(120),
  email: email.optional(),
  phone: telefonoWhatsApp.optional(),
});
export type CustomerDetails = z.infer<typeof customerDetailsSchema>;

const startsAt = z.iso.datetime({ offset: true });
const notes = z.string().trim().max(1000).optional();

/** Reserva anónima: el cliente proporciona sus detalles y recibe un token de gestión. */
export const publicBookingSchema = z.strictObject({
  serviceId: z.uuid(),
  resourceId: z.uuid(),
  startsAt,
  customer: customerDetailsSchema,
  notes,
});
export type PublicBooking = z.infer<typeof publicBookingSchema>;

/** Reserva ingresada por personal: una visita o una llamada telefónica. */
export const staffBookingSchema = z
  .strictObject({
    serviceId: z.uuid(),
    resourceId: z.uuid(),
    startsAt,
    customerId: z.uuid().optional(),
    customer: customerDetailsSchema.optional(),
    status: z.enum(['confirmed', 'pending']).default('confirmed'),
    notes,
  })
  .refine((v) => (v.customerId === undefined) !== (v.customer === undefined), {
    message: 'Dame customerId o customer',
    path: ['customerId'],
  });
export type StaffBooking = z.infer<typeof staffBookingSchema>;

export const rescheduleSchema = z.strictObject({ startsAt });
export type Reschedule = z.infer<typeof rescheduleSchema>;

export const cancelSchema = z.strictObject({
  reason: z.string().trim().max(300).optional(),
});
export type Cancel = z.infer<typeof cancelSchema>;

export const listBookingsQuerySchema = z
  .strictObject({
    /** Instantes (con desplazamiento). La ventana es semiabierta: [desde, hasta). */
    from: startsAt,
    to: startsAt,
    resourceId: z.uuid().optional(),
  })
  .refine((q) => Date.parse(q.from) < Date.parse(q.to), {
    message: 'desde debe ser antes de hasta',
    path: ['to'],
  })
  .refine((q) => Date.parse(q.to) - Date.parse(q.from) <= 31 * 86_400_000, {
    message: 'La ventana puede tener como máximo 31 días',
    path: ['to'],
  });
export type ListBookingsQuery = z.infer<typeof listBookingsQuerySchema>;
