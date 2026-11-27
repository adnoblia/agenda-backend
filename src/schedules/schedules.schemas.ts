import { z } from 'zod';
import { isClockTime, toMinutes } from '../common/validators/time.js';

const clock = z.string().refine(isClockTime, 'Use HH:MM, e.g. 09:30');

/** One working block, e.g. Monday 09:00-13:00. Times are local to the resource's zone. */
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

/** Replaces the whole weekly schedule of one resource. */
export const replaceWorkingHoursSchema = z.strictObject({
  hours: z.array(block).max(70),
});
export type ReplaceWorkingHours = z.infer<typeof replaceWorkingHoursSchema>;

export const createExceptionSchema = z
  .strictObject({
    /** null = the whole business (a public holiday, for example). */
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
