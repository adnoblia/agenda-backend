import { DateTime } from 'luxon';

/** Everything a booking message needs, already loaded. Pure: no database, no clock. */
export interface BookingFacts {
  businessName: string;
  customerName: string;
  serviceName: string;
  resourceName: string;
  startsAt: Date;
  endsAt: Date;
  /** The zone the business reads its own times in. */
  timezone: string;
  priceCents: number;
  currency: string;
  /** Where the customer can reach the business, if known. */
  businessPhone?: string | null;
}

export interface RenderedMessage {
  subject: string;
  text: string;
  html: string;
}

const LOCALE = 'es-AR';

export function formatWhen(at: Date, zone: string): string {
  return DateTime.fromJSDate(at, { zone }).setLocale(LOCALE).toFormat("cccc d 'de' LLLL 'a las' HH:mm");
}

export function formatMoney(cents: number, currency: string): string {
  return new Intl.NumberFormat(LOCALE, { style: 'currency', currency }).format(cents / 100);
}

/** HTML-escapes user-provided text. Every value from a customer or a business goes through this. */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

type Kind = 'confirmed' | 'requested' | 'cancelled' | 'rescheduled' | 'reminder';

function render(kind: Kind, f: BookingFacts, extra: { hoursBefore?: number } = {}): RenderedMessage {
  const when = formatWhen(f.startsAt, f.timezone);
  const price = formatMoney(f.priceCents, f.currency);
  const phone = f.businessPhone ? `Teléfono: ${f.businessPhone}` : '';

  const lines: Record<Kind, { subject: string; intro: string }> = {
    confirmed: {
      subject: `Tu turno en ${f.businessName} está confirmado`,
      intro: 'Tu turno quedó confirmado.',
    },
    requested: {
      subject: `Recibimos tu solicitud en ${f.businessName}`,
      intro: 'Recibimos tu solicitud. Te avisaremos cuando la confirmemos.',
    },
    cancelled: {
      subject: `Cancelaste tu turno en ${f.businessName}`,
      intro: 'Tu turno fue cancelado.',
    },
    rescheduled: {
      subject: `Cambiamos tu turno en ${f.businessName}`,
      intro: 'Tu turno fue reprogramado.',
    },
    reminder: {
      subject: `Recordatorio: tu turno en ${f.businessName} es ${extra.hoursBefore && extra.hoursBefore >= 24 ? 'mañana' : 'pronto'}`,
      intro: `Te recordamos tu turno${extra.hoursBefore ? ` en ${extra.hoursBefore} hora${extra.hoursBefore === 1 ? '' : 's'}` : ''}.`,
    },
  };
  const { subject, intro } = lines[kind];

  const details = [
    ['Servicio', f.serviceName],
    ['Con', f.resourceName],
    ['Cuándo', when],
    ['Precio', price],
  ] as const;

  const text = [
    `Hola ${f.customerName},`,
    '',
    intro,
    '',
    ...details.map(([label, value]) => `${label}: ${value}`),
    '',
    phone,
    `— ${f.businessName}`,
  ]
    .filter((line, i, all) => !(line === '' && all[i - 1] === ''))
    .join('\n');

  const html = `<!doctype html><html><body style="font-family:system-ui,sans-serif;color:#1f2933">
<p>Hola ${escapeHtml(f.customerName)},</p>
<p>${escapeHtml(intro)}</p>
<table style="border-collapse:collapse">
${details
  .map(
    ([label, value]) =>
      `<tr><td style="padding:4px 12px 4px 0;color:#616e7c">${label}</td><td style="padding:4px 0"><strong>${escapeHtml(value)}</strong></td></tr>`,
  )
  .join('\n')}
</table>
${f.businessPhone ? `<p>${escapeHtml(phone)}</p>` : ''}
<p>— ${escapeHtml(f.businessName)}</p>
</body></html>`;

  return { subject, text, html };
}

/**
 * The body variables of a WhatsApp template, in the order the templates expect them:
 * customer, business, service, resource, and when.
 */
export function whatsappParams(f: BookingFacts): string[] {
  return [f.customerName, f.businessName, f.serviceName, f.resourceName, formatWhen(f.startsAt, f.timezone)];
}

export const bookingMessages = {
  confirmed: (f: BookingFacts) => render('confirmed', f),
  requested: (f: BookingFacts) => render('requested', f),
  cancelled: (f: BookingFacts) => render('cancelled', f),
  rescheduled: (f: BookingFacts) => render('rescheduled', f),
  reminder: (f: BookingFacts, hoursBefore: number) => render('reminder', f, { hoursBefore }),
};
