import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { createTestApp, bearer, signUp, uniqueSuffix, type Session } from './support/create-app.js';
import type { Business } from './support/fixtures.js';

describe('Public availability (e2e)', () => {
  let app: NestExpressApplication;

  beforeAll(async () => {
    app = await createTestApp();
  }, 30_000);

  afterAll(async () => {
    await app?.close();
  });

  const api = () => request(app.getHttpServer());

  /** Un negocio cuyo recurso trabaja en el horario semanal dado y ofrece un servicio. */
  async function setUpBusiness(opts: {
    owner: Session;
    timezone?: string;
    hours: { weekday: number; start: string; end: string }[];
    service?: { durationMinutes: number; bufferBeforeMinutes?: number; bufferAfterMinutes?: number };
  }) {
    const suffix = uniqueSuffix();
    const created = await api()
      .post('/api/v1/tenants')
      .set(bearer(opts.owner))
      .send({
        name: `Negocio ${suffix}`,
        slug: `avail-${suffix}`,
        timezone: opts.timezone ?? 'America/Argentina/Buenos_Aires',
      })
      .expect(201);
    const b: Business & { slug: string } = {
      tenantId: created.body.id,
      ownerMembershipId: '',
      roleId: () => '',
      slug: created.body.slug,
    };
    const members = await api()
      .get(`/api/v1/tenants/${b.tenantId}/staff`)
      .set(bearer(opts.owner))
      .expect(200);
    b.ownerMembershipId = members.body[0].id;

    // Se permiten reservas con un año de anticipación para que las fechas de prueba de 2027 caigan dentro de la ventana.
    await api()
      .patch(`/api/v1/tenants/${b.tenantId}/settings`)
      .set(bearer(opts.owner))
      .send({ maxAdvanceDays: 365 })
      .expect(200);

    const resource = await api()
      .post(`/api/v1/tenants/${b.tenantId}/resources`)
      .set(bearer(opts.owner))
      .send({ type: 'staff', name: 'Profesional', membershipId: b.ownerMembershipId })
      .expect(201);
    await api()
      .put(`/api/v1/tenants/${b.tenantId}/resources/${resource.body.id}/working-hours`)
      .set(bearer(opts.owner))
      .send({ hours: opts.hours })
      .expect(200);

    const service = await api()
      .post(`/api/v1/tenants/${b.tenantId}/services`)
      .set(bearer(opts.owner))
      .send({
        name: 'Consulta',
        durationMinutes: opts.service?.durationMinutes ?? 30,
        bufferBeforeMinutes: opts.service?.bufferBeforeMinutes ?? 0,
        bufferAfterMinutes: opts.service?.bufferAfterMinutes ?? 0,
      })
      .expect(201);
    await api()
      .put(`/api/v1/tenants/${b.tenantId}/resources/${resource.body.id}/services`)
      .set(bearer(opts.owner))
      .send({ services: [{ serviceId: service.body.id }] })
      .expect(200);

    return { business: b, resourceId: resource.body.id as string, serviceId: service.body.id as string };
  }

  const search = (slug: string, query: Record<string, string>) =>
    api().get(`/api/v1/public/${slug}/availability`).query(query);

  it('offers grid starts that fit the service and its buffer inside working hours', async () => {
    const owner = await signUp(app, 'av-basic');
    const { business, serviceId } = await setUpBusiness({
      owner,
      hours: [{ weekday: 1, start: '09:00', end: '10:00' }],
      service: { durationMinutes: 30, bufferAfterMinutes: 10 },
    });

    const res = await search(business.slug, { serviceId, from: '2027-01-04', to: '2027-01-04' }).expect(200);

    // Las 09:30 necesitarían su margen de 10 minutos después de las 10:00, así que no se ofrecen.
    expect(res.body.slots.map((s: { localTime: string }) => s.localTime)).toEqual(['09:00', '09:15']);
    expect(res.body.slots[0]).toMatchObject({
      localDate: '2027-01-04',
      timezone: 'America/Argentina/Buenos_Aires',
      startsAt: '2027-01-04T12:00:00.000Z',
    });
  });

  it('does not offer a resource that does not accept bookings', async () => {
    const owner = await signUp(app, 'av-off');
    const { business, resourceId, serviceId } = await setUpBusiness({
      owner,
      hours: [{ weekday: 1, start: '09:00', end: '10:00' }],
    });
    await api()
      .patch(`/api/v1/tenants/${business.tenantId}/resources/${resourceId}`)
      .set(bearer(owner))
      .send({ acceptsBookings: false })
      .expect(200);

    const res = await search(business.slug, { serviceId, from: '2027-01-04', to: '2027-01-04' }).expect(200);
    expect(res.body.slots).toEqual([]);
  });

  it('closes the day for a business-wide holiday', async () => {
    const owner = await signUp(app, 'av-holiday');
    const { business, serviceId } = await setUpBusiness({
      owner,
      hours: [{ weekday: 1, start: '09:00', end: '10:00' }],
    });
    await api()
      .post(`/api/v1/tenants/${business.tenantId}/schedule-exceptions`)
      .set(bearer(owner))
      .send({ kind: 'holiday', startsAt: '2027-01-04T00:00:00-03:00', endsAt: '2027-01-05T00:00:00-03:00' })
      .expect(201);

    const res = await search(business.slug, { serviceId, from: '2027-01-04', to: '2027-01-04' }).expect(200);
    expect(res.body.slots).toEqual([]);
  });

  it('removes only the blocked part of a day for a vacation', async () => {
    const owner = await signUp(app, 'av-partial');
    const { business, resourceId, serviceId } = await setUpBusiness({
      owner,
      hours: [{ weekday: 1, start: '09:00', end: '11:00' }],
    });
    await api()
      .post(`/api/v1/tenants/${business.tenantId}/schedule-exceptions`)
      .set(bearer(owner))
      .send({
        resourceId,
        kind: 'block',
        startsAt: '2027-01-04T09:00:00-03:00',
        endsAt: '2027-01-04T10:00:00-03:00',
      })
      .expect(201);

    const res = await search(business.slug, { serviceId, from: '2027-01-04', to: '2027-01-04' }).expect(200);
    expect(res.body.slots[0].localTime).toBe('10:00');
  });

  it('opens extra hours outside the usual schedule', async () => {
    const owner = await signUp(app, 'av-extra');
    const { business, resourceId, serviceId } = await setUpBusiness({
      owner,
      hours: [{ weekday: 1, start: '09:00', end: '10:00' }],
    });
    await api()
      .post(`/api/v1/tenants/${business.tenantId}/schedule-exceptions`)
      .set(bearer(owner))
      .send({
        resourceId,
        kind: 'extra_hours',
        startsAt: '2027-01-04T18:00:00-03:00',
        endsAt: '2027-01-04T19:00:00-03:00',
      })
      .expect(201);

    const res = await search(business.slug, { serviceId, from: '2027-01-04', to: '2027-01-04' }).expect(200);
    const times = res.body.slots.map((s: { localTime: string }) => s.localTime);
    expect(times).toContain('18:00');
    expect(times).toContain('09:00');
  });

  it('offers 09:00 local on the Madrid day the clocks move forward', async () => {
    const owner = await signUp(app, 'av-dst');
    const { business, serviceId } = await setUpBusiness({
      owner,
      timezone: 'Europe/Madrid',
      hours: [{ weekday: 7, start: '09:00', end: '10:00' }],
    });

    const res = await search(business.slug, { serviceId, from: '2027-03-28', to: '2027-03-28' }).expect(200);
    expect(res.body.slots[0]).toMatchObject({
      localTime: '09:00',
      // Ya empezó el horario de verano (+02:00), así que las 09:00 locales son las 07:00 UTC.
      startsAt: '2027-03-28T07:00:00.000Z',
    });
  });

  it('answers 404 for an unknown business and never leaks other businesses', async () => {
    const owner = await signUp(app, 'av-unknown');
    const { serviceId } = await setUpBusiness({ owner, hours: [{ weekday: 1, start: '09:00', end: '10:00' }] });

    await search(`no-such-business-${uniqueSuffix()}`, { serviceId, from: '2027-01-04', to: '2027-01-04' }).expect(404);
  });

  it('rejects a range over 31 days and a range that runs backwards', async () => {
    const owner = await signUp(app, 'av-range');
    const { business, serviceId } = await setUpBusiness({ owner, hours: [{ weekday: 1, start: '09:00', end: '10:00' }] });

    await search(business.slug, { serviceId, from: '2027-01-01', to: '2027-02-15' }).expect(400);
    await search(business.slug, { serviceId, from: '2027-01-10', to: '2027-01-04' }).expect(400);
  });

  it('lets anonymous visitors read availability but exposes no internal fields', async () => {
    const owner = await signUp(app, 'av-anon');
    const { business, serviceId } = await setUpBusiness({ owner, hours: [{ weekday: 1, start: '09:00', end: '10:00' }] });

    const res = await search(business.slug, { serviceId, from: '2027-01-04', to: '2027-01-04' }).expect(200);
    expect(Object.keys(res.body.slots[0]).sort()).toEqual(
      ['endsAt', 'localDate', 'localTime', 'resourceId', 'startsAt', 'timezone'],
    );
  });

  describe('catalog', () => {
    const catalog = (slug: string) => api().get(`/api/v1/public/${slug}/catalog`);

    it('lists active services and bookable resources with the services each one offers', async () => {
      const owner = await signUp(app, 'cat-on');
      const { business, resourceId, serviceId } = await setUpBusiness({
        owner,
        hours: [{ weekday: 1, start: '09:00', end: '10:00' }],
      });

      const res = await catalog(business.slug).expect(200);
      expect(res.body.tenant).toMatchObject({ slug: business.slug, timezone: 'America/Argentina/Buenos_Aires' });
      expect(res.body.services).toEqual([
        expect.objectContaining({ id: serviceId, name: 'Consulta', durationMinutes: 30 }),
      ]);
      expect(res.body.resources).toEqual([
        expect.objectContaining({ id: resourceId, serviceIds: [serviceId] }),
      ]);
    });

    it('hides inactive services and resources that do not accept bookings', async () => {
      const owner = await signUp(app, 'cat-off');
      const { business, resourceId, serviceId } = await setUpBusiness({
        owner,
        hours: [{ weekday: 1, start: '09:00', end: '10:00' }],
      });
      await api()
        .patch(`/api/v1/tenants/${business.tenantId}/services/${serviceId}`)
        .set(bearer(owner))
        .send({ active: false })
        .expect(200);
      await api()
        .patch(`/api/v1/tenants/${business.tenantId}/resources/${resourceId}`)
        .set(bearer(owner))
        .send({ acceptsBookings: false })
        .expect(200);

      const res = await catalog(business.slug).expect(200);
      expect(res.body.services).toEqual([]);
      expect(res.body.resources).toEqual([]);
    });

    it('answers 404 for an unknown business', async () => {
      await catalog('no-existe-nunca').expect(404);
    });
  });
});
