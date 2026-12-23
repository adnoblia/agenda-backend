import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { createTestApp, bearer, signUp, uniqueSuffix, type Session } from './support/create-app.js';
import { createBusiness } from './support/fixtures.js';

describe('Ajustes de cobro y teléfono (e2e)', () => {
  let app: NestExpressApplication;

  beforeAll(async () => {
    app = await createTestApp();
  }, 30_000);

  afterAll(async () => {
    await app?.close();
  });

  const api = () => request(app.getHttpServer());

  const payment = {
    paymentHolder: 'Ana Pérez',
    paymentAccount: '0000003100012345678901',
    paymentAlias: 'ana.peluqueria',
    whatsappPhone: '+54 11 5555-0100',
  };

  async function setUp(label: string): Promise<{ owner: Session; tenantId: string }> {
    const owner = await signUp(app, label);
    const b = await createBusiness(app, owner);
    return { owner, tenantId: b.tenantId };
  }

  it('asks for the customer phone by default, and the owner can turn that off', async () => {
    const { owner, tenantId } = await setUp('pay-phone-owner');
    const before = await api().get(`/api/v1/tenants/${tenantId}/settings`).set(bearer(owner)).expect(200);
    expect(before.body.requireCustomerPhone).toBe(true);

    const after = await api()
      .patch(`/api/v1/tenants/${tenantId}/settings`)
      .set(bearer(owner))
      .send({ requireCustomerPhone: false })
      .expect(200);
    expect(after.body.requireCustomerPhone).toBe(false);
  });

  it('stores the payment details, with the business WhatsApp in E.164', async () => {
    const { owner, tenantId } = await setUp('pay-store-owner');
    const res = await api()
      .patch(`/api/v1/tenants/${tenantId}/settings`)
      .set(bearer(owner))
      .send(payment)
      .expect(200);
    expect(res.body).toMatchObject({
      paymentHolder: 'Ana Pérez',
      paymentAccount: '0000003100012345678901',
      paymentAlias: 'ana.peluqueria',
      whatsappPhone: '+541155550100',
    });
  });

  it('refuses a service that requires payment until every payment detail is set', async () => {
    const { owner, tenantId } = await setUp('pay-service-owner');
    const service = { name: 'Manicura', durationMinutes: 45, requiresPayment: true };

    await api()
      .post(`/api/v1/tenants/${tenantId}/services`)
      .set(bearer(owner))
      .send(service)
      .expect(422)
      .expect((res) => expect(res.body.errorCode).toBe('PAYMENT_DETAILS_MISSING'));

    await api()
      .patch(`/api/v1/tenants/${tenantId}/settings`)
      .set(bearer(owner))
      .send({ paymentHolder: 'Ana Pérez', paymentAccount: '123', paymentAlias: 'ana' })
      .expect(200);
    await api()
      .post(`/api/v1/tenants/${tenantId}/services`)
      .set(bearer(owner))
      .send(service)
      .expect(422)
      .expect((res) => expect(res.body.errorCode).toBe('PAYMENT_DETAILS_MISSING'));

    await api().patch(`/api/v1/tenants/${tenantId}/settings`).set(bearer(owner)).send({ whatsappPhone: '+5491155550100' }).expect(200);
    await api().post(`/api/v1/tenants/${tenantId}/services`).set(bearer(owner)).send(service).expect(201);
  });

  it('refuses to remove a payment detail that an active service needs', async () => {
    const { owner, tenantId } = await setUp('pay-remove-owner');
    await api().patch(`/api/v1/tenants/${tenantId}/settings`).set(bearer(owner)).send(payment).expect(200);
    await api()
      .post(`/api/v1/tenants/${tenantId}/services`)
      .set(bearer(owner))
      .send({ name: 'Manicura', durationMinutes: 45, requiresPayment: true })
      .expect(201);

    await api()
      .patch(`/api/v1/tenants/${tenantId}/settings`)
      .set(bearer(owner))
      .send({ paymentAlias: null })
      .expect(422)
      .expect((res) => expect(res.body.errorCode).toBe('PAYMENT_DETAILS_MISSING'));

    const settings = await api().get(`/api/v1/tenants/${tenantId}/settings`).set(bearer(owner)).expect(200);
    expect(settings.body.paymentAlias).toBe('ana.peluqueria');
  });

  it('tells the public booking page the phone rule, the payment data, and which services pay in advance', async () => {
    const owner = await signUp(app, 'pay-catalog-owner');
    const suffix = uniqueSuffix();
    const created = await api()
      .post('/api/v1/tenants')
      .set(bearer(owner))
      .send({ name: `Catálogo ${suffix}`, slug: `catalogo-${suffix}`, timezone: 'America/Argentina/Buenos_Aires' })
      .expect(201);
    const tenantId: string = created.body.id;
    await api()
      .patch(`/api/v1/tenants/${tenantId}/settings`)
      .set(bearer(owner))
      .send({ ...payment, requireCustomerPhone: false })
      .expect(200);
    await api()
      .post(`/api/v1/tenants/${tenantId}/services`)
      .set(bearer(owner))
      .send({ name: 'Manicura', category: 'Uñas', durationMinutes: 45, priceCents: 1500000, requiresPayment: true })
      .expect(201);

    const catalog = await api().get(`/api/v1/public/${created.body.slug}/catalog`).expect(200);
    expect(catalog.body.tenant).toMatchObject({
      requireCustomerPhone: false,
      payment: {
        holder: 'Ana Pérez',
        account: '0000003100012345678901',
        alias: 'ana.peluqueria',
        whatsappPhone: '+541155550100',
      },
    });
    expect(catalog.body.services).toEqual([
      expect.objectContaining({ name: 'Manicura', category: 'Uñas', requiresPayment: true }),
    ]);
  });
});
