import { missingPaymentDetails } from './payment-details.js';

const completos = {
  paymentHolder: 'Ana Pérez',
  paymentAccount: '0000003100012345678901',
  paymentAlias: 'ana.peluqueria',
  whatsappPhone: '+541155550100',
};

describe('missingPaymentDetails', () => {
  it('reports nothing when every payment field is set', () => {
    expect(missingPaymentDetails(completos)).toEqual([]);
  });

  it('names each field that is missing, in Spanish', () => {
    expect(
      missingPaymentDetails({ ...completos, paymentAlias: null, whatsappPhone: null }),
    ).toEqual(['alias', 'WhatsApp del negocio']);
  });

  it('treats a blank value as missing', () => {
    expect(missingPaymentDetails({ ...completos, paymentHolder: '   ' })).toEqual(['titular']);
  });
});
