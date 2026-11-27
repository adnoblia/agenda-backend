import { buildInvite } from './calendar.js';

const base = {
  uid: '5f1c2a0e-9b7d-4c3e-8a1f-0123456789ab',
  startsAt: new Date('2027-01-04T12:00:00Z'),
  endsAt: new Date('2027-01-04T12:30:00Z'),
  summary: 'Consulta en Clínica Sur',
  description: 'Con la Dra. Ana, sala 1; llegar 5 minutos antes',
  location: 'Av. Siempre Viva 742, Sala 1',
};

describe('calendar invite', () => {
  it('describes one event with a stable UID, in UTC, confirmed', () => {
    const ics = buildInvite({ ...base, method: 'REQUEST' });
    expect(ics).toContain('BEGIN:VCALENDAR');
    expect(ics).toContain('METHOD:REQUEST');
    expect(ics).toContain(`UID:${base.uid}@agenda`);
    expect(ics).toContain('DTSTART:20270104T120000Z');
    expect(ics).toContain('DTEND:20270104T123000Z');
    expect(ics).toContain('STATUS:CONFIRMED');
    expect(ics).toContain('END:VEVENT');
  });

  it('marks a cancellation so the calendar removes the event', () => {
    const ics = buildInvite({ ...base, method: 'CANCEL' });
    expect(ics).toContain('METHOD:CANCEL');
    expect(ics).toContain('STATUS:CANCELLED');
  });

  it('escapes commas and semicolons in free text as RFC 5545 requires', () => {
    const ics = buildInvite({ ...base, method: 'REQUEST', description: 'Llegar antes; traer DNI, carnet' });
    expect(ics).toContain('Llegar antes\\; traer DNI\\, carnet');
  });
});
