import { horarioRecordatorioWhatsApp } from './whatsapp-timing.js';

describe('horarioRecordatorioWhatsApp', () => {
  const comenzaEn = new Date('2027-01-04T12:00:00.000Z');

  it('envía una hora antes de que se cierre la ventana de cancelación', () => {
    // Cancelable hasta 24 horas antes: la ventana se cierra un las 12:00 del día anterior, el recordatorio un las 11:00.
    expect(horarioRecordatorioWhatsApp(comenzaEn, 24).toISOString()).toBe('2027-01-03T11:00:00.000Z');
  });

  it('envía una hora antes de la cita cuando la cancelación es gratuita hasta el inicio', () => {
    expect(horarioRecordatorioWhatsApp(comenzaEn, 0).toISOString()).toBe('2027-01-04T11:00:00.000Z');
  });

  it('sigue cualquier número de horas configurado', () => {
    expect(horarioRecordatorioWhatsApp(comenzaEn, 48).toISOString()).toBe('2027-01-02T11:00:00.000Z');
  });
});
