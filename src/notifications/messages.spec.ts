import { escapeHtml, formatMoney, formatWhen, bookingMessages, type BookingFacts } from './messages.js';

const facts: BookingFacts = {
  businessName: 'Clínica Sur',
  customerName: 'María <Pérez>',
  serviceName: 'Consulta',
  resourceName: 'Dra. Ana',
  startsAt: new Date('2027-01-04T12:00:00Z'),
  endsAt: new Date('2027-01-04T12:30:00Z'),
  timezone: 'America/Argentina/Buenos_Aires',
  priceCents: 1250000,
  currency: 'ARS',
};

describe('booking messages', () => {
  it('shows the time in the business zone, not in UTC', () => {
    expect(formatWhen(facts.startsAt, 'America/Argentina/Buenos_Aires')).toMatch(/09:00/);
  });

  it('formats money in pesos with two decimals and a currency sign', () => {
    expect(formatMoney(1250000, 'ARS')).toMatch(/12\.500,00/);
  });

  it('escapes customer-provided text in the HTML part', () => {
    const { html } = bookingMessages.confirmed(facts);
    expect(html).toContain('María &lt;Pérez&gt;');
    expect(html).not.toContain('<Pérez>');
  });

  it('escapes every special character', () => {
    expect(escapeHtml(`<a href="x">'&'</a>`)).toBe('&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;');
  });

  it('writes a confirmation with its subject, the details, and no doubled blank lines', () => {
    const message = bookingMessages.confirmed(facts);
    expect(message.subject).toBe('Tu turno en Clínica Sur está confirmado');
    expect(message.text).toContain('Cuándo: ');
    expect(message.text).not.toMatch(/\n\n\n/);
  });

  it('marks a cancellation and a reschedule with their own subjects', () => {
    expect(bookingMessages.cancelled(facts).subject).toMatch(/Cancelaste/);
    expect(bookingMessages.rescheduled(facts).subject).toMatch(/Cambiamos/);
  });

  it('describes a reminder by how far ahead it is', () => {
    expect(bookingMessages.reminder(facts, 24).subject).toMatch(/mañana/);
    expect(bookingMessages.reminder(facts, 1).subject).toMatch(/pronto/);
  });
});
