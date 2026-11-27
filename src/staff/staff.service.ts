import { Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { DatabaseContext } from '../database/database-context.js';
import { AuditService } from '../audit/audit.service.js';
import { isPgError, PG_UNIQUE_VIOLATION } from '../database/pg-errors.js';
import { DomainError } from '../common/errors/domain.error.js';
import { Membership, type MembershipStatus } from './membership.entity.js';
import { Role } from '../roles/role.entity.js';
import { OWNER_SYSTEM_KEY } from '../roles/permissions.js';
import { User } from '../identity/user.entity.js';
import { Tenant } from '../tenants/tenant.entity.js';
import { In, Not } from 'typeorm';
import type { InviteStaff, UpdateStaff } from './staff.schemas.js';

export interface MemberView {
  id: string;
  userId: string;
  name: string;
  email: string;
  roleId: string;
  roleName: string;
  jobTitle: string | null;
  status: MembershipStatus;
}

export interface MyMembershipView {
  id: string;
  tenantId: string;
  tenantSlug: string;
  tenantName: string;
  tenantStatus: string;
  jobTitle: string | null;
  status: MembershipStatus;
}

@Injectable()
export class StaffService {
  constructor(
    private readonly db: DatabaseContext,
    private readonly audit: AuditService,
  ) {}

  async list(tenantId: string): Promise<MemberView[]> {
    const memberships = await this.db.withTenant(tenantId, (manager) =>
      manager.find(Membership, {
        where: { tenantId },
        relations: { role: true },
        order: { createdAt: 'ASC' },
      }),
    );
    const users = await this.usersById(memberships.map((m) => m.userId));

    return memberships.map((m) => {
      const user = users.get(m.userId);
      return {
        id: m.id,
        userId: m.userId,
        name: user?.name ?? '',
        email: user?.email ?? '',
        roleId: m.roleId,
        roleName: m.role.name,
        jobTitle: m.jobTitle,
        status: m.status,
      };
    });
  }

  /**
   * Adds an existing account to the business as `invited`. The person joins
   * only when they accept, so an owner cannot attach someone without consent.
   */
  async invite(tenantId: string, actorId: string, input: InviteStaff): Promise<MemberView> {
    const user = await this.db.global((manager) =>
      manager.findOne(User, { where: { email: input.email } }),
    );
    if (!user) {
      throw new DomainError(
        'USER_NOT_FOUND',
        'No account with that email. The person must sign up first.',
        404,
      );
    }

    const id = randomUUID();
    try {
      await this.db.withTenant(tenantId, async (manager) => {
        const role = await manager.findOne(Role, { where: { id: input.roleId, tenantId } });
        if (!role) {
          throw new DomainError('ROLE_NOT_FOUND', 'That role does not exist in this business', 422);
        }
        await manager.insert(Membership, {
          id,
          tenantId,
          userId: user.id,
          roleId: input.roleId,
          jobTitle: input.jobTitle ?? null,
          status: 'invited',
        });
        await this.audit.record(manager, {
          tenantId,
          actorUserId: actorId,
          entity: 'membership',
          entityId: id,
          action: 'create',
          diff: { email: input.email, roleId: input.roleId, jobTitle: input.jobTitle ?? null },
        });
      }, actorId);
    } catch (error) {
      if (isPgError(error, PG_UNIQUE_VIOLATION)) {
        throw new DomainError('ALREADY_MEMBER', 'This person already belongs to the business', 409);
      }
      throw error;
    }

    const [member] = await this.list(tenantId).then((all) => all.filter((m) => m.id === id));
    return member!;
  }

  async update(
    tenantId: string,
    actorId: string,
    membershipId: string,
    input: UpdateStaff,
  ): Promise<MemberView> {
    await this.db.withTenant(tenantId, async (manager) => {
      const current = await manager.findOne(Membership, {
        where: { id: membershipId, tenantId },
        relations: { role: true },
      });
      if (!current) throw new NotFoundException('Membership not found');

      if (input.roleId !== undefined && input.roleId !== current.roleId) {
        const role = await manager.findOne(Role, { where: { id: input.roleId, tenantId } });
        if (!role) {
          throw new DomainError('ROLE_NOT_FOUND', 'That role does not exist in this business', 422);
        }
      }

      const losesOwner =
        current.status === 'active' &&
        current.role.systemKey === OWNER_SYSTEM_KEY &&
        ((input.roleId !== undefined && input.roleId !== current.roleId) ||
          input.status === 'disabled');
      if (losesOwner) {
        const otherOwners = await manager.count(Membership, {
          where: {
            tenantId,
            status: 'active',
            id: Not(membershipId),
            role: { systemKey: OWNER_SYSTEM_KEY },
          },
        });
        if (otherOwners === 0) {
          throw new DomainError('LAST_OWNER', 'A business must keep at least one active owner', 422);
        }
      }

      const changes: Partial<Membership> = {};
      if (input.roleId !== undefined) changes.roleId = input.roleId;
      if (input.jobTitle !== undefined) changes.jobTitle = input.jobTitle;
      if (input.status !== undefined) changes.status = input.status;
      if (Object.keys(changes).length > 0) {
        await manager.update(Membership, { id: membershipId, tenantId }, changes);
        await this.audit.record(manager, {
          tenantId,
          actorUserId: actorId,
          entity: 'membership',
          entityId: membershipId,
          action: 'update',
          diff: { ...input },
        });
      }
    }, actorId);

    const member = (await this.list(tenantId)).find((m) => m.id === membershipId);
    if (!member) throw new NotFoundException('Membership not found');
    return member;
  }

  /** Every membership of the signed-in user, invitations included. */
  async myMemberships(userId: string): Promise<MyMembershipView[]> {
    const memberships = await this.db.withUser(userId, (manager) =>
      manager.find(Membership, { where: { userId } }),
    );
    if (memberships.length === 0) return [];

    const tenants = await this.db.global((manager) =>
      manager.find(Tenant, { where: { id: In(memberships.map((m) => m.tenantId)) } }),
    );
    const byId = new Map(tenants.map((t) => [t.id, t]));

    return memberships.map((m) => {
      const tenant = byId.get(m.tenantId);
      return {
        id: m.id,
        tenantId: m.tenantId,
        tenantSlug: tenant?.slug ?? '',
        tenantName: tenant?.name ?? '',
        tenantStatus: tenant?.status ?? 'deleted',
        jobTitle: m.jobTitle,
        status: m.status,
      };
    });
  }

  /** Accepts an invitation addressed to `userId`. Other people's invitations are not found. */
  async accept(userId: string, membershipId: string): Promise<MyMembershipView> {
    const invitation = await this.db.withUser(userId, (manager) =>
      manager.findOne(Membership, {
        where: { id: membershipId, userId, status: 'invited' },
      }),
    );
    if (!invitation) throw new NotFoundException('Invitation not found');

    await this.db.withTenant(
      invitation.tenantId,
      async (manager) => {
        await manager.update(
          Membership,
          { id: membershipId, tenantId: invitation.tenantId, userId, status: 'invited' },
          { status: 'active' },
        );
        await this.audit.record(manager, {
          tenantId: invitation.tenantId,
          actorUserId: userId,
          entity: 'membership',
          entityId: membershipId,
          action: 'update',
          diff: { status: { from: 'invited', to: 'active' } },
        });
      },
      userId,
    );

    const mine = await this.myMemberships(userId);
    const accepted = mine.find((m) => m.id === membershipId);
    if (!accepted) throw new NotFoundException('Invitation not found');
    return accepted;
  }

  private async usersById(ids: string[]): Promise<Map<string, User>> {
    if (ids.length === 0) return new Map();
    const users = await this.db.global((manager) =>
      manager.find(User, { where: { id: In(ids) } }),
    );
    return new Map(users.map((u) => [u.id, u]));
  }
}
