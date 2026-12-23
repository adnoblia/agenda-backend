import { TenantPolicy } from './tenant.policy.js';
import type { DatabaseContext } from '../database/database-context.js';
import type { User } from '../identity/user.entity.js';

const TENANT = '5f1c2a0e-9b7d-4c3e-8a1f-0123456789ab';
const alice = { id: 'a0000000-0000-4000-8000-000000000001' } as User;

/** Una política cuya base de datos responde con la membresía y el rol dados. */
function policyWith(membership: object | null, role: object | null = null, suspendedAgendas = 0) {
  const manager = {
    findOne: vi.fn(async (entity: { name: string }) => {
      if (entity.name === 'Membership') return membership;
      if (entity.name === 'Tenant') return { status: 'active' };
      return role;
    }),
    /** Cuenta las agendas de la persona que están en una sede suspendida. */
    createQueryBuilder: vi.fn(() => {
      const query = { innerJoin: () => query, where: () => query, andWhere: () => query, getCount: async () => suspendedAgendas };
      return query;
    }),
  };
  const withTenant = vi.fn(async (_tenant: string, work: (m: unknown) => unknown) => work(manager));
  const db = { withTenant } as unknown as DatabaseContext;
  return { policy: new TenantPolicy(db), withTenant };
}

describe('TenantPolicy', () => {
  it('denies guests without touching the database', async () => {
    const { policy, withTenant } = policyWith(null);

    expect(await policy.isMember(null, TENANT)).toBe(false);
    expect(await policy.can(null, TENANT, 'staff.manage')).toBe(false);
    expect(withTenant).not.toHaveBeenCalled();
  });

  it('denies a malformed tenant id without querying', async () => {
    const { policy, withTenant } = policyWith({ roleId: 'r' }, { permissions: ['staff.manage'] });

    expect(await policy.can(alice, 'not-a-uuid', 'staff.manage')).toBe(false);
    expect(withTenant).not.toHaveBeenCalled();
  });

  it('denies a user with no active membership', async () => {
    const { policy } = policyWith(null);
    expect(await policy.isMember(alice, TENANT)).toBe(false);
  });

  it('allows a member for any permission their role holds, and denies the rest', async () => {
    const { policy } = policyWith(
      { roleId: 'role-1' },
      { permissions: ['bookings.read.own', 'schedules.manage.own'] },
    );

    expect(await policy.isMember(alice, TENANT)).toBe(true);
    expect(await policy.can(alice, TENANT, 'bookings.read.own')).toBe(true);
    expect(await policy.can(alice, TENANT, 'staff.manage')).toBe(false);
  });

  it('denies a member whose agenda is in a suspended location, even with the permission', async () => {
    const { policy } = policyWith({ roleId: 'role-1', id: 'm-1' }, { permissions: ['bookings.read.own'] }, 1);

    expect(await policy.isMember(alice, TENANT)).toBe(false);
    expect(await policy.can(alice, TENANT, 'bookings.read.own')).toBe(false);
  });

  it('runs the lookup inside the tenant scope, for the acting user', async () => {
    const { policy, withTenant } = policyWith({ roleId: 'r' }, { permissions: [] });
    await policy.isMember(alice, TENANT);

    expect(withTenant).toHaveBeenCalledWith(TENANT, expect.any(Function), alice.id);
  });
});
