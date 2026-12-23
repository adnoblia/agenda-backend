import { z } from 'zod';

const instant = z.iso.datetime({ offset: true });
const MAX_DAYS = 366;

/** Una ventana de tiempo para el panel: semiabierta [from, to), de un año como máximo. */
export const panelRangeSchema = z
  .strictObject({ from: instant, to: instant })
  .refine((q) => Date.parse(q.from) < Date.parse(q.to), { message: 'from must be before to', path: ['to'] })
  .refine((q) => Date.parse(q.to) - Date.parse(q.from) <= MAX_DAYS * 86_400_000, {
    message: `The window can be at most ${MAX_DAYS} days`,
    path: ['to'],
  });
export type PanelRange = z.infer<typeof panelRangeSchema>;
