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
