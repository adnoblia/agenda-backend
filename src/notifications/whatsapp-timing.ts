const HORA = 60 * 60_000;

/**
 * Cuándo sale el recordatorio de WhatsApp: una hora antes del momento en que
 * el cliente ya no puede cancelar gratis. Con una ventana de 24 horas, una
 * reserva un las 10:00 recibe su recordatorio un las 09:00 del día anterior.
 */
export function horarioRecordatorioWhatsApp(comenzaEn: Date, cancelarGratisHastaHoras: number): Date {
  return new Date(comenzaEn.getTime() - (cancelarGratisHastaHoras + 1) * HORA);
}
