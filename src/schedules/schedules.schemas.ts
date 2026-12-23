import { z } from 'zod';
import { isClockTime, toMinutes } from '../common/validators/time.js';

const clock = z.string().refine(isClockTime, 'Use HH:MM, e.g. 09:30');

/** Un bloque laboral, p. ej. lunes de 09:00 a 13:00. Las horas son locales a la zona del recurso. */
const block = z
  .strictObject({
    weekday: z.number().int().min(1).max(7),
    start: clock,
    end: clock,
  })
  .refine((b) => isClockTime(b.start) && isClockTime(b.end) && toMinutes(b.start) < toMinutes(b.end), {
    message: 'start must be before end',
    path: ['end'],
  });

/** Reemplaza el horario semanal completo de un recurso. */
export const replaceWorkingHoursSchema = z.strictObject({
  hours: z.array(block).max(70),
});
export type ReplaceWorkingHours = z.infer<typeof replaceWorkingHoursSchema>;

export const createExceptionSchema = z
  .strictObject({
    /** null = todo el negocio (un feriado, por ejemplo). */
    resourceId: z.uuid().nullable().optional(),
    kind: z.enum(['vacation', 'holiday', 'block', 'extra_hours']),
    startsAt: z.iso.datetime({ offset: true }),
    endsAt: z.iso.datetime({ offset: true }),
    reason: z.string().trim().max(200).optional(),
  })
  .refine((value) => Date.parse(value.startsAt) < Date.parse(value.endsAt), {
    message: 'startsAt must be before endsAt',
    path: ['endsAt'],
  });
export type CreateException = z.infer<typeof createExceptionSchema>;

export const listExceptionsQuerySchema = z.strictObject({
  resourceId: z.uuid().optional(),
});
export type ListExceptionsQuery = z.infer<typeof listExceptionsQuerySchema>;
