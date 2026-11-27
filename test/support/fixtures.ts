import request from 'supertest';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { bearer, type Session, uniqueSuffix } from './create-app.js';

export type Api = ReturnType<typeof request>;

/** Creates a business owned by `owner` and resolves its seeded role ids by name. */
export async function createBusiness(app: NestExpressApplication, owner: Session) {
  const suffix = uniqueSuffix();
  const created = await request(app.getHttpServer())
    .post('/api/v1/tenants')
    .set(bearer(owner))
    .send({ name: `Negocio ${suffix}`, slug: `negocio-${suffix}`, timezone: 'America/Argentina/Buenos_Aires' })
    .expect(201);
  const tenantId = created.body.id as string;

  const roles = await request(app.getHttpServer())
    .get(`/api/v1/tenants/${tenantId}/roles`)
    .set(bearer(owner))
    .expect(200);
  const roleByName = (name: string) =>
    roles.body.find((r: { name: string }) => r.name === name).id as string;

  const staff = await request(app.getHttpServer())
    .get(`/api/v1/tenants/${tenantId}/staff`)
    .set(bearer(owner))
    .expect(200);
  return {
    tenantId,
    ownerMembershipId: staff.body[0].id as string,
    roleId: roleByName,
  };
}

export type Business = Awaited<ReturnType<typeof createBusiness>>;

/** Invites `person` with the named role and has them accept. Returns the membership id. */
export async function addStaff(
  app: NestExpressApplication,
  owner: Session,
  business: Business,
  person: Session,
  roleName: string,
): Promise<string> {
  const invited = await request(app.getHttpServer())
    .post(`/api/v1/tenants/${business.tenantId}/staff`)
    .set(bearer(owner))
    .send({ email: person.user.email, roleId: business.roleId(roleName) })
    .expect(201);
  await request(app.getHttpServer())
    .post(`/api/v1/me/memberships/${invited.body.id}/accept`)
    .set(bearer(person))
    .expect(200);
  return invited.body.id as string;
}
