import { normalizarTelefonoWhatsApp } from './phone.js';

describe('normalizarTelefonoWhatsApp', () => {
  it('elimina espacios, guiones y paréntesis de un número internacional', () => {
    expect(normalizarTelefonoWhatsApp('+54 11 5555-0100')).toBe('+541155550100');
    expect(normalizarTelefonoWhatsApp('+54 (11) 5555 0100')).toBe('+541155550100');
  });

  it('acepta un número ya compacto', () => {
    expect(normalizarTelefonoWhatsApp('+5491155550100')).toBe('+5491155550100');
  });

  it('rechaza números sin código de país', () => {
    expect(normalizarTelefonoWhatsApp('11 5555 0100')).toBeNull();
    expect(normalizarTelefonoWhatsApp('01155550100')).toBeNull();
  });

  it('rechaza números demasiado cortos o largos', () => {
    expect(normalizarTelefonoWhatsApp('+5411')).toBeNull();
    expect(normalizarTelefonoWhatsApp('+' + '1'.repeat(16))).toBeNull();
  });

  it('rechaza letras y otros símbolos', () => {
    expect(normalizarTelefonoWhatsApp('+54 11 CALL-ME')).toBeNull();
    expect(normalizarTelefonoWhatsApp('+5411.5555.0100')).toBeNull();
  });
});
