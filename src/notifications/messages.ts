import { DateTime } from 'luxon';

/** Todo lo que necesita un mensaje de reserva, ya cargado. Puro: sin base de datos ni reloj. */
export interface BookingFacts {
  businessName: string;
  customerName: string;
  serviceName: string;
  resourceName: string;
  startsAt: Date;
  endsAt: Date;
  /** La zona en la que el negocio lee sus propios horarios. */
  timezone: string;
  priceCents: number;
  currency: string;
  /** Dónde puede contactar el cliente al negocio, si se conoce. */
  businessPhone?: string | null;
  /** Datos de cobro por transferencia; solo los usa el mensaje de pago. */
  paymentHolder?: string | null;
  paymentAccount?: string | null;
  paymentAlias?: string | null;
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

/** Escapa el HTML del texto que aporta el usuario. Todo valor de un cliente o de un negocio pasa por aquí. */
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
 * Las variables del cuerpo de una plantilla de WhatsApp, en el orden que esperan las plantillas:
 * cliente, negocio, servicio, recurso y cuándo.
 */
export function whatsappParams(f: BookingFacts): string[] {
  return [f.customerName, f.businessName, f.serviceName, f.resourceName, formatWhen(f.startsAt, f.timezone)];
}

/**
 * Pide el pago de un turno con servicio que cobra por adelantado: monto, titular, cuenta y alias,
 * y a qué WhatsApp mandar el comprobante. La reserva queda pendiente hasta que el negocio lo revisa.
 */
function renderPayment(f: BookingFacts): RenderedMessage {
  const when = formatWhen(f.startsAt, f.timezone);
  const price = formatMoney(f.priceCents, f.currency);
  const subject = `Falta el pago de tu turno en ${f.businessName}`;
  const intro = `Para confirmar tu turno transferí ${price} a la cuenta de abajo y enviá el comprobante por WhatsApp${
    f.businessPhone ? ` al ${f.businessPhone}` : ''
  }.`;
  const details: Array<[string, string]> = [
    ['Servicio', f.serviceName],
    ['Con', f.resourceName],
    ['Cuándo', when],
    ['Precio', price],
    ...(f.paymentHolder ? [['Titular', f.paymentHolder] as [string, string]] : []),
    ...(f.paymentAccount ? [['Cuenta', f.paymentAccount] as [string, string]] : []),
    ...(f.paymentAlias ? [['Alias', f.paymentAlias] as [string, string]] : []),
  ];

  const text = [
    `Hola ${f.customerName},`,
    '',
    intro,
    '',
    ...details.map(([label, value]) => `${label}: ${value}`),
    '',
    `— ${f.businessName}`,
  ].join('\n');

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
<p>— ${escapeHtml(f.businessName)}</p>
</body></html>`;

  return { subject, text, html };
}

/** Variables de la plantilla de pago: las cinco habituales y luego monto, titular, cuenta, alias y WhatsApp. */
export function paymentWhatsappParams(f: BookingFacts): string[] {
  return [
    ...whatsappParams(f),
    formatMoney(f.priceCents, f.currency),
    f.paymentHolder ?? '',
    f.paymentAccount ?? '',
    f.paymentAlias ?? '',
    f.businessPhone ?? '',
  ];
}

export const bookingMessages = {
  paymentRequested: (f: BookingFacts) => renderPayment(f),
  confirmed: (f: BookingFacts) => render('confirmed', f),
  requested: (f: BookingFacts) => render('requested', f),
  cancelled: (f: BookingFacts) => render('cancelled', f),
  rescheduled: (f: BookingFacts) => render('rescheduled', f),
  reminder: (f: BookingFacts, hoursBefore: number) => render('reminder', f, { hoursBefore }),
};
