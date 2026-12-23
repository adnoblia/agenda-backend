import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { DatabaseContext } from '../src/database/database-context.js';
import { createTestApp, bearer, signUp, uniqueSuffix, type Session } from './support/create-app.js';

const api = (app: NestExpressApplication) => request(app.getHttpServer());

/** Crea un negocio cuyo propietario es `owner` y devuelve su id y los roles precargados. */
async function createTenant(app: NestExpressApplication, owner: Session) {
  const suffix = uniqueSuffix();
  const created = await api(app)
    .post('/api/v1/tenants')
    .set(bearer(owner))
    .send({
      name: `Clínica ${suffix}`,
      slug: `clinica-${suffix}`,
      timezone: 'America/Argentina/Buenos_Aires',
    })
    .expect(201);

  const tenantId: string = created.body.id;
  const roles = await api(app)
    .get(`/api/v1/tenants/${tenantId}/roles`)
    .set(bearer(owner))
    .expect(200);
  const roleId = (name: string) =>
    roles.body.find((r: { name: string }) => r.name === name).id as string;

  const members = await api(app)
    .get(`/api/v1/tenants/${tenantId}/staff`)
    .set(bearer(owner))
    .expect(200);
  return {
    tenantId,
    ownerMembershipId: members.body[0].id as string,
    roleId,
  };
}

/** Invita a `person` con `roleName` y devuelve el id de la membresía después de que acepte. */
async function addStaff(
  app: NestExpressApplication,
  owner: Session,
  tenant: { tenantId: string; roleId: (name: string) => string },
  person: Session,
  roleName: string,
): Promise<string> {
  const invited = await api(app)
    .post(`/api/v1/tenants/${tenantId(tenant)}/staff`)
    .set(bearer(owner))
    .send({ email: person.user.email, roleId: tenant.roleId(roleName) })
    .expect(201);
  await api(app)
    .post(`/api/v1/me/memberships/${invited.body.id}/accept`)
    .set(bearer(person))
    .expect(200);
  return invited.body.id as string;
}

function tenantId(tenant: { tenantId: string }): string {
  return tenant.tenantId;
}

describe('Identity, tenants and permissions (e2e)', () => {
  let app: NestExpressApplication;

  beforeAll(async () => {
    app = await createTestApp();
  }, 30_000);

  afterAll(async () => {
    await app?.close();
  });

  describe('authentication', () => {
    it('signs up, returning tokens and the public user only', async () => {
      const session = await signUp(app, 'signup');

      expect(session.accessToken).toEqual(expect.any(String));
      expect(session.refreshToken).toEqual(expect.any(String));
      expect(session.user).not.toHaveProperty('passwordHash');
    });

    it('rejects a duplicate email with 409 EMAIL_TAKEN', async () => {
      const session = await signUp(app, 'dup');
      await api(app)
        .post('/api/v1/auth/sign-up')
        .send({ email: session.user.email, password: 'another long password', name: 'Dup' })
        .expect(409)
        .expect((res) => expect(res.body.errorCode).toBe('EMAIL_TAKEN'));
    });

    it('rejects a short password with the validation format', async () => {
      await api(app)
        .post('/api/v1/auth/sign-up')
        .send({ email: `short-${uniqueSuffix()}@example.test`, password: 'short', name: 'X' })
        .expect(400)
        .expect((res) => expect(res.body.errorCode).toBe('VALIDATION_FAILED'));
    });

    it('answers a wrong password and an unknown email identically', async () => {
      const session = await signUp(app, 'enum');

      const wrongPassword = await api(app)
        .post('/api/v1/auth/sign-in')
        .send({ email: session.user.email, password: 'not the password' })
        .expect(401);
      const unknownEmail = await api(app)
        .post('/api/v1/auth/sign-in')
        .send({ email: `nobody-${uniqueSuffix()}@example.test`, password: 'not the password' })
        .expect(401);

      expect(wrongPassword.body).toEqual(unknownEmail.body);
    });

    it('refreshes once and detects reuse by revoking the whole family', async () => {
      const session = await signUp(app, 'reuse');

      const rotated = await api(app)
        .post('/api/v1/auth/refresh')
        .send({ refreshToken: session.refreshToken })
        .expect(200);
      expect(rotated.body.refreshToken).not.toBe(session.refreshToken);

      // Presentar otra vez el token ya usado es una señal de robo.
      await api(app)
        .post('/api/v1/auth/refresh')
        .send({ refreshToken: session.refreshToken })
        .expect(401);

      // El sucesor del mismo inicio de sesión tampoco funciona ya.
      await api(app)
        .post('/api/v1/auth/refresh')
        .send({ refreshToken: rotated.body.refreshToken })
        .expect(401);
    });

    it('requires a bearer token for protected routes', () => {
      return api(app).get('/api/v1/me').expect(401);
    });

    it('returns the account and its memberships from /me', async () => {
      const session = await signUp(app, 'me');
      const me = await api(app).get('/api/v1/me').set(bearer(session)).expect(200);

      expect(me.body.user.email).toBe(session.user.email);
      expect(me.body.memberships).toEqual([]);
    });
  });

  describe('tenants, roles and staff', () => {
    it('gives the creator an owner membership and the seeded roles', async () => {
      const owner = await signUp(app, 'owner');
      const tenant = await createTenant(app, owner);

      const roles = await api(app)
        .get(`/api/v1/tenants/${tenant.tenantId}/roles`)
        .set(bearer(owner))
        .expect(200);
      expect(roles.body.map((r: { name: string }) => r.name).sort()).toEqual(['Empleado', 'Owner']);
      expect(roles.body.find((r: { name: string }) => r.name === 'Owner').system).toBe(true);
    });

    it('rejects a duplicate business URL with 409 SLUG_TAKEN', async () => {
      const owner = await signUp(app, 'slug');
      const suffix = uniqueSuffix();
      const body = { name: 'A', slug: `taken-${suffix}`, timezone: 'UTC' };
      await api(app).post('/api/v1/tenants').set(bearer(owner)).send(body).expect(201);
      await api(app)
        .post('/api/v1/tenants')
        .set(bearer(owner))
        .send(body)
        .expect(409)
        .expect((res) => expect(res.body.errorCode).toBe('SLUG_TAKEN'));
    });

    it('rejects an unknown IANA time zone', async () => {
      const owner = await signUp(app, 'tz');
      await api(app)
        .post('/api/v1/tenants')
        .set(bearer(owner))
        .send({ name: 'A', slug: `tz-${uniqueSuffix()}`, timezone: 'Mars/Olympus' })
        .expect(400);
    });

    it('invites an existing account, which joins only after accepting', async () => {
      const owner = await signUp(app, 'inviter');
      const tenant = await createTenant(app, owner);
      const person = await signUp(app, 'invitee');

      const invited = await api(app)
        .post(`/api/v1/tenants/${tenant.tenantId}/staff`)
        .set(bearer(owner))
        .send({ email: person.user.email, roleId: tenant.roleId('Empleado') })
        .expect(201);
      expect(invited.body.status).toBe('invited');

      // Todavía no es miembro: el negocio no es accesible.
      await api(app)
        .get(`/api/v1/tenants/${tenant.tenantId}`)
        .set(bearer(person))
        .expect(403);

      await api(app)
        .post(`/api/v1/me/memberships/${invited.body.id}/accept`)
        .set(bearer(person))
        .expect(200);

      await api(app)
        .get(`/api/v1/tenants/${tenant.tenantId}`)
        .set(bearer(person))
        .expect(200);
    });

    it('returns 404 when an unknown email is invited', async () => {
      const owner = await signUp(app, 'nobody-owner');
      const tenant = await createTenant(app, owner);
      await api(app)
        .post(`/api/v1/tenants/${tenant.tenantId}/staff`)
        .set(bearer(owner))
        .send({ email: `ghost-${uniqueSuffix()}@example.test`, roleId: tenant.roleId('Empleado') })
        .expect(404)
        .expect((res) => expect(res.body.errorCode).toBe('USER_NOT_FOUND'));
    });

    it('lets an employee see their business but not change its settings', async () => {
      const owner = await signUp(app, 'pro-owner');
      const tenant = await createTenant(app, owner);
      const pro = await signUp(app, 'pro');
      await addStaff(app, owner, { tenantId: tenant.tenantId, roleId: tenant.roleId }, pro, 'Empleado');

      await api(app).get(`/api/v1/tenants/${tenant.tenantId}/roles`).set(bearer(pro)).expect(403);
      await api(app)
        .patch(`/api/v1/tenants/${tenant.tenantId}/settings`)
        .set(bearer(pro))
        .send({ holdMinutes: 5 })
        .expect(403);
      await api(app)
        .post(`/api/v1/tenants/${tenant.tenantId}/staff`)
        .set(bearer(pro))
        .send({ email: owner.user.email, roleId: tenant.roleId('Empleado') })
        .expect(403);
    });

    it('keeps one business invisible to the owner of another', async () => {
      const ownerA = await signUp(app, 'tenant-a');
      const ownerB = await signUp(app, 'tenant-b');
      const a = await createTenant(app, ownerA);
      await createTenant(app, ownerB);

      await api(app).get(`/api/v1/tenants/${a.tenantId}/staff`).set(bearer(ownerB)).expect(403);
      await api(app).patch(`/api/v1/tenants/${a.tenantId}`).set(bearer(ownerB)).send({ name: 'x' }).expect(403);
    });

    it('applies a disabled member on the next request', async () => {
      const owner = await signUp(app, 'live-owner');
      const tenant = await createTenant(app, owner);
      const member = await signUp(app, 'live-member');
      const membershipId = await addStaff(app, owner, { tenantId: tenant.tenantId, roleId: tenant.roleId }, member, 'Empleado');

      await api(app).get(`/api/v1/tenants/${tenant.tenantId}`).set(bearer(member)).expect(200);

      await api(app)
        .patch(`/api/v1/tenants/${tenant.tenantId}/staff/${membershipId}`)
        .set(bearer(owner))
        .send({ status: 'disabled' })
        .expect(200);

      await api(app).get(`/api/v1/tenants/${tenant.tenantId}`).set(bearer(member)).expect(403);
    });

    it('locks the owner role and refuses to delete seeded roles', async () => {
      const owner = await signUp(app, 'locks');
      const tenant = await createTenant(app, owner);

      await api(app)
        .patch(`/api/v1/tenants/${tenant.tenantId}/roles/${tenant.roleId('Owner')}`)
        .set(bearer(owner))
        .send({ permissions: [] })
        .expect(422)
        .expect((res) => expect(res.body.errorCode).toBe('OWNER_ROLE_LOCKED'));

      await api(app)
        .delete(`/api/v1/tenants/${tenant.tenantId}/roles/${tenant.roleId('Empleado')}`)
        .set(bearer(owner))
        .expect(422)
        .expect((res) => expect(res.body.errorCode).toBe('SYSTEM_ROLE_PROTECTED'));
    });

    it('lets a business create and delete its own roles, with exact permissions', async () => {
      const owner = await signUp(app, 'custom');
      const tenant = await createTenant(app, owner);

      const created = await api(app)
        .post(`/api/v1/tenants/${tenant.tenantId}/roles`)
        .set(bearer(owner))
        .send({ name: 'Peluquero', permissions: ['bookings.read.own', 'bookings.confirm.own'] })
        .expect(201);
      expect(created.body.permissions).toEqual(['bookings.read.own', 'bookings.confirm.own']);
      expect(created.body.system).toBe(false);

      await api(app)
        .delete(`/api/v1/tenants/${tenant.tenantId}/roles/${created.body.id}`)
        .set(bearer(owner))
        .expect(204);
    });

    it('refuses to give a business role any permission beyond its own agenda', async () => {
      const owner = await signUp(app, 'custom-refused');
      const tenant = await createTenant(app, owner);

      await api(app)
        .post(`/api/v1/tenants/${tenant.tenantId}/roles`)
        .set(bearer(owner))
        .send({ name: 'Caja', permissions: ['bookings.read.any', 'reports.read'] })
        .expect(422)
        .expect((res) => expect(res.body.errorCode).toBe('PERMISSION_NOT_ASSIGNABLE'));
    });

    it('refuses to leave a business without an active owner', async () => {
      const owner = await signUp(app, 'last-owner');
      const tenant = await createTenant(app, owner);

      await api(app)
        .patch(`/api/v1/tenants/${tenant.tenantId}/staff/${tenant.ownerMembershipId}`)
        .set(bearer(owner))
        .send({ roleId: tenant.roleId('Empleado') })
        .expect(422)
        .expect((res) => expect(res.body.errorCode).toBe('LAST_OWNER'));
    });

    it('updates settings within their limits and rejects unknown fields', async () => {
      const owner = await signUp(app, 'settings');
      const tenant = await createTenant(app, owner);

      const updated = await api(app)
        .patch(`/api/v1/tenants/${tenant.tenantId}/settings`)
        .set(bearer(owner))
        .send({ holdMinutes: 7, slotGranularityMinutes: 30 })
        .expect(200);
      expect(updated.body.holdMinutes).toBe(7);
      expect(updated.body.slotGranularityMinutes).toBe(30);

      await api(app)
        .patch(`/api/v1/tenants/${tenant.tenantId}/settings`)
        .set(bearer(owner))
        .send({ slotGranularityMinutes: 7 })
        .expect(400);
      await api(app)
        .patch(`/api/v1/tenants/${tenant.tenantId}/settings`)
        .set(bearer(owner))
        .send({ tenantId: 'someone-else' })
        .expect(400);
    });
  });

  describe('row-level security', () => {
    it('returns no tenant rows when a query runs without a tenant scope', async () => {
      const owner = await signUp(app, 'rls-none');
      const tenant = await createTenant(app, owner);
      const db = app.get(DatabaseContext);

      const rows = await db.global((em) =>
        em.query(`SELECT id FROM roles WHERE tenant_id = $1`, [tenant.tenantId]),
      );
      expect(rows).toEqual([]);
    });

    it('hides another tenant even when the query asks for it by id', async () => {
      const ownerA = await signUp(app, 'rls-a');
      const ownerB = await signUp(app, 'rls-b');
      const a = await createTenant(app, ownerA);
      const b = await createTenant(app, ownerB);
      const db = app.get(DatabaseContext);

      // Con alcance en B, pero la consulta nombra explícitamente el tenant_id de A.
      const leaked = await db.withTenant(b.tenantId, (em) =>
        em.query(`SELECT id FROM roles WHERE tenant_id = $1`, [a.tenantId]),
      );
      expect(leaked).toEqual([]);

      const own = await db.withTenant(b.tenantId, (em) =>
        em.query(`SELECT id FROM roles WHERE tenant_id = $1`, [b.tenantId]),
      );
      expect(own.length).toBe(2);
    });

    it('rejects a write that would move a row into another tenant', async () => {
      const owner = await signUp(app, 'rls-write');
      const other = await signUp(app, 'rls-write-other');
      const mine = await createTenant(app, owner);
      const theirs = await createTenant(app, other);
      const db = app.get(DatabaseContext);

      await expect(
        db.withTenant(mine.tenantId, (em) =>
          em.query(
            `INSERT INTO roles (id, tenant_id, name, permissions)
             VALUES (gen_random_uuid(), $1, 'Intrusa', '{}')`,
            [theirs.tenantId],
          ),
        ),
      ).rejects.toThrow(/row-level security/);
    });
  });
});
