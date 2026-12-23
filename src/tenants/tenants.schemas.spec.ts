import { createTenantSchema, updateSettingsSchema } from './tenants.schemas.js';

describe('createTenantSchema', () => {
  const valid = { name: 'Clínica Sur', slug: 'clinica-sur', timezone: 'America/Santiago' };

  it('applies Argentine defaults for locale and currency', () => {
    const parsed = createTenantSchema.parse(valid);
    expect(parsed.locale).toBe('es-AR');
    expect(parsed.currency).toBe('ARS');
  });

  it.each(['A', 'Clinica', 'con espacios', '-inicio', 'fin-', 'a'.repeat(41)])(
    'rejects the slug %s',
    (slug) => expect(createTenantSchema.safeParse({ ...valid, slug }).success).toBe(false),
  );

  it('rejects a time zone that does not exist', () => {
    expect(createTenantSchema.safeParse({ ...valid, timezone: 'Mars/Olympus' }).success).toBe(false);
  });

  it('rejects fields it does not declare (no mass assignment)', () => {
    expect(
      createTenantSchema.safeParse({ ...valid, status: 'suspended' }).success,
    ).toBe(false);
  });
});

describe('updateSettingsSchema', () => {
  it('accepts only the granularities the grid supports', () => {
    expect(updateSettingsSchema.safeParse({ slotGranularityMinutes: 15 }).success).toBe(true);
    expect(updateSettingsSchema.safeParse({ slotGranularityMinutes: 7 }).success).toBe(false);
  });

  it('bounds the advance window to a year', () => {
    expect(updateSettingsSchema.safeParse({ maxAdvanceDays: 366 }).success).toBe(false);
  });
});

describe('payment and reservation settings', () => {
  it('normalizes the business WhatsApp to E.164', () => {
    const parsed = updateSettingsSchema.parse({ whatsappPhone: '+54 11 5555-0100' });
    expect(parsed.whatsappPhone).toBe('+541155550100');
  });

  it('turns an empty WhatsApp into null', () => {
    expect(updateSettingsSchema.parse({ whatsappPhone: '' }).whatsappPhone).toBeNull();
  });

  it('rejects a WhatsApp without a country code', () => {
    expect(updateSettingsSchema.safeParse({ whatsappPhone: '1155550100' }).success).toBe(false);
  });

  it('accepts the payment details and the phone rule as they are', () => {
    const parsed = updateSettingsSchema.parse({
      requireCustomerPhone: false,
      paymentHolder: 'Ana Pérez',
      paymentAccount: '0000003100012345678901',
      paymentAlias: 'ana.peluqueria',
    });
    expect(parsed).toMatchObject({ requireCustomerPhone: false, paymentAlias: 'ana.peluqueria' });
  });
});

