import { Policy } from '@nestjs/authorization';
import { Injectable } from '@nestjs/common';
import { DatabaseContext } from '../database/database-context.js';
import { isUuid } from '../common/validators/uuid.js';
import { Membership } from '../staff/membership.entity.js';
import { Role } from '../roles/role.entity.js';
import type { Permission } from '../roles/permissions.js';
import { Resource } from '../resources/resource.entity.js';
import type { User } from '../identity/user.entity.js';
import { Tenant, type TenantStatus } from '../tenants/tenant.entity.js';

interface ActiveMembership {
  id: string;
  permissions: Permission[];
  tenantStatus: TenantStatus;
}

/**
 * The only permission that still works on a suspended business: it is how
 * the business is reactivated. A deleted business answers nothing.
 */
const WORKS_WHILE_SUSPENDED: Permission = 'tenant.account.manage';

/**
 * Answers "may this user do X in this tenant?" from the database on every
 * call. Roles are never read from token claims, so a role change or a
 * deactivated membership applies on the very next request.
 *
 * Abilities take the user first and may receive `null` for a guest, which
 * must be denied.
 */
@Policy()
@Injectable()
export class TenantPolicy {
  constructor(private readonly db: DatabaseContext) {}

  /** Active membership in the tenant, any role. */
  async isMember(user: User | null, tenantId: string): Promise<boolean> {
    const membership = await this.activeMembership(user, tenantId);
    return membership !== null && membership.tenantStatus === 'active';
  }

  /** Active membership whose role holds `permission`. */
  async can(user: User | null, tenantId: string, permission: Permission): Promise<boolean> {
    const membership = await this.activeMembership(user, tenantId);
    if (!membership) return false;
    if (membership.permissions.includes(permission) === false) return false;
    if (membership.tenantStatus === 'active') return true;
    return membership.tenantStatus === 'suspended' && permission === WORKS_WHILE_SUSPENDED;
  }

  /** Schedules of one resource (see resourceAccess). */
  async canManageSchedule(user: User | null, tenantId: string, resourceId: string): Promise<boolean> {
    return this.resourceAccess(user, tenantId, resourceId, 'schedules');
  }

  /** Bookings of one resource: `bookings.manage.any`, or `bookings.manage.own` for one's own agenda. */
  async canManageBooking(user: User | null, tenantId: string, resourceId: string): Promise<boolean> {
    return this.resourceAccess(user, tenantId, resourceId, 'bookings');
  }

  /**
   * Which bookings a staff member may read: all of them with `bookings.read.any`,
   * only their own agenda with `bookings.read.own`, otherwise nothing.
   */
  async bookingReadScope(
    user: User | null,
    tenantId: string,
  ): Promise<{ all: true } | { all: false; membershipId: string } | null> {
    const membership = await this.activeMembership(user, tenantId);
    if (!membership || membership.tenantStatus !== 'active') return null;
    if (membership.permissions.includes('bookings.read.any')) return { all: true };
    if (membership.permissions.includes('bookings.read.own')) {
      return { all: false, membershipId: membership.id };
    }
    return null;
  }

  /**
   * `<area>.manage.any` covers every resource; `<area>.manage.own` covers only
   * the resource linked to the caller's own membership.
   */
  private async resourceAccess(
    user: User | null,
    tenantId: string,
    resourceId: string,
    area: 'schedules' | 'bookings',
  ): Promise<boolean> {
    if (!isUuid(resourceId)) return false;
    const membership = await this.activeMembership(user, tenantId);
    if (!membership || membership.tenantStatus !== 'active') return false;
    if (membership.permissions.includes(`${area}.manage.any` as Permission)) return true;
    if (!membership.permissions.includes(`${area}.manage.own` as Permission)) return false;

    const owner = await this.db.withTenant(
      tenantId,
      (manager) =>
        manager.findOne(Resource, {
          where: { id: resourceId, tenantId },
          select: { membershipId: true },
        }),
      user?.id,
    );
    return owner !== null && owner.membershipId === membership.id;
  }

  private async activeMembership(
    user: User | null,
    tenantId: string,
  ): Promise<ActiveMembership | null> {
    if (!user || !isUuid(tenantId)) return null;

    return this.db.withTenant(
      tenantId,
      async (manager) => {
        const membership = await manager.findOne(Membership, {
          where: { tenantId, userId: user.id, status: 'active' },
          select: { id: true, roleId: true },
        });
        if (!membership) return null;

        const role = await manager.findOne(Role, {
          where: { id: membership.roleId, tenantId },
          select: { permissions: true },
        });
        const tenant = await manager.findOne(Tenant, { where: { id: tenantId }, select: { status: true } });
        if (!role || !tenant) return null;
        return { id: membership.id, permissions: role.permissions, tenantStatus: tenant.status };
      },
      user.id,
    );
  }
}
