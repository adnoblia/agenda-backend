/**
 * WhatsApp necesita un número internacional: un signo más, el código de país y el
 * número del suscriptor, nada más. Los espacios, guiones y paréntesis se eliminan
 * primero, así que "+54 11 5555-0100" y "+5411 55550100" son el mismo número.
 */
const E164 = /^\+[1-9]\d{7,14}$/;

/** Devuelve el número en forma E.164, o null si no puede ser un número de WhatsApp. */
export function normalizarTelefonoWhatsApp(raw: string): string | null {
  const compacto = raw.replace(/[\s\-()]/g, '');
  return E164.test(compacto) ? compacto : null;
}
