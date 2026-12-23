import { escapeHtml, formatMoney, formatWhen, bookingMessages, paymentWhatsappParams, type BookingFacts } from './messages.js';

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

  describe('pago por transferencia', () => {
    const pago: BookingFacts = {
      ...facts,
      businessPhone: '+541155550100',
      paymentHolder: 'Ana Pérez',
      paymentAccount: '0000003100012345678901',
      paymentAlias: 'ana.<peluqueria>',
    };

    it('asks for the transfer: amount, holder, account and alias, and where to send the receipt', () => {
      const msg = bookingMessages.paymentRequested(pago);
      expect(msg.subject).toContain('Clínica Sur');
      expect(msg.text).toContain(formatMoney(1250000, 'ARS'));
      expect(msg.text).toContain('Titular: Ana Pérez');
      expect(msg.text).toContain('Cuenta: 0000003100012345678901');
      expect(msg.text).toContain('Alias: ana.<peluqueria>');
      expect(msg.text).toContain('comprobante por WhatsApp al +541155550100');
    });

    it('escapes the alias in the HTML part', () => {
      const msg = bookingMessages.paymentRequested(pago);
      expect(msg.html).toContain('ana.&lt;peluqueria&gt;');
      expect(msg.html).not.toContain('ana.<peluqueria>');
    });

    it('sends the WhatsApp template the amount and the payment data after the usual five values', () => {
      const params = paymentWhatsappParams(pago);
      expect(params).toHaveLength(10);
      expect(params.slice(5)).toEqual([
        formatMoney(1250000, 'ARS'),
        'Ana Pérez',
        '0000003100012345678901',
        'ana.<peluqueria>',
        '+541155550100',
      ]);
    });
  });
});
