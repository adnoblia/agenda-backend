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
import { syncMembership } from '../roles/role-services.sync.js';
import { RoleService } from '../roles/role-service.entity.js';
import { Resource } from '../resources/resource.entity.js';
import { Location } from '../locations/location.entity.js';
import type { EntityManager } from 'typeorm';

export interface MemberView {
  id: string;
  userId: string;
  name: string;
  email: string;
  roleId: string;
  roleName: string;
  jobTitle: string | null;
  status: MembershipStatus;
  /** Sede de la agenda de la persona; null si no tiene sede. */
  locationId: string | null;
  /** Servicios que hace por su puesto. */
  serviceIds: string[];
}

export interface MyMembershipView {
  id: string;
  tenantId: string;
  tenantSlug: string;
  tenantName: string;
  tenantStatus: string;
  jobTitle: string | null;
  status: MembershipStatus;
  /** Permisos de su puesto. El dueño tiene todos; quien no está activo no tiene ninguno. */
  permissions: string[];
}

@Injectable()
export class StaffService {
  constructor(
    private readonly db: DatabaseContext,
    private readonly audit: AuditService,
  ) {}

  async list(tenantId: string): Promise<MemberView[]> {
    const { memberships, agendas, links } = await this.db.withTenant(tenantId, async (manager) => {
      const memberships = await manager.find(Membership, {
        where: { tenantId },
        relations: { role: true },
        order: { createdAt: 'ASC' },
      });
      const agendas = memberships.length
        ? await manager.find(Resource, {
            where: { tenantId, type: 'staff', membershipId: In(memberships.map((m) => m.id)) },
          })
        : [];
      const roleIds = [...new Set(memberships.map((m) => m.roleId))];
      const links = roleIds.length
        ? await manager.find(RoleService, { where: { tenantId, roleId: In(roleIds) } })
        : [];
      return { memberships, agendas, links };
    });
    const users = await this.usersById(memberships.map((m) => m.userId));

    const locationByMembership = new Map(agendas.map((a) => [a.membershipId, a.locationId]));
    const servicesByRole = new Map<string, string[]>();
    for (const link of links) {
      servicesByRole.set(link.roleId, [...(servicesByRole.get(link.roleId) ?? []), link.serviceId]);
    }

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
        locationId: locationByMembership.get(m.id) ?? null,
        serviceIds: servicesByRole.get(m.roleId) ?? [],
      };
    });
  }

  /**
   * Agrega una cuenta existente al negocio como `invited`. La persona se une
   * solo cuando acepta, así un propietario no puede vincular a alguien sin su consentimiento.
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
        if (input.locationId) {
          await this.assignLocation(manager, tenantId, id, user.name || user.email, input.locationId);
        }
        await this.audit.record(manager, {
          tenantId,
          actorUserId: actorId,
          entity: 'membership',
          entityId: id,
          action: 'create',
          diff: {
            email: input.email,
            roleId: input.roleId,
            jobTitle: input.jobTitle ?? null,
            locationId: input.locationId ?? null,
          },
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
      const owner = (await this.usersById([current.userId])).get(current.userId);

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
        if (changes.roleId !== undefined) await syncMembership(manager, tenantId, membershipId);
      }
      if (input.locationId !== undefined) {
        await this.assignLocation(
          manager,
          tenantId,
          membershipId,
          owner?.name || owner?.email || 'Agenda',
          input.locationId,
        );
      }
      if (Object.keys(input).length > 0) {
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

  /** Todas las membresías del usuario con sesión iniciada, invitaciones incluidas. */
  async myMemberships(userId: string): Promise<MyMembershipView[]> {
    const memberships = await this.db.withUser(userId, (manager) =>
      manager.find(Membership, { where: { userId } }),
    );
    if (memberships.length === 0) return [];

    const tenants = await this.db.global((manager) =>
      manager.find(Tenant, { where: { id: In(memberships.map((m) => m.tenantId)) } }),
    );
    const byId = new Map(tenants.map((t) => [t.id, t]));
    const permissions = await this.permissionsOf(memberships);

    return memberships.map((m, i) => {
      const tenant = byId.get(m.tenantId);
      return {
        id: m.id,
        tenantId: m.tenantId,
        tenantSlug: tenant?.slug ?? '',
        tenantName: tenant?.name ?? '',
        tenantStatus: tenant?.status ?? 'deleted',
        jobTitle: m.jobTitle,
        status: m.status,
        permissions: permissions[i]!,
      };
    });
  }

  /** Permisos del rol de cada membresía. Los roles tienen RLS, así que se leen dentro de cada negocio. */
  private async permissionsOf(memberships: Membership[]): Promise<string[][]> {
    const result: string[][] = [];
    for (const m of memberships) {
      if (m.status !== 'active') {
        result.push([]);
        continue;
      }
      const role = await this.db.withTenant(m.tenantId, (manager) =>
        manager.findOne(Role, { where: { id: m.roleId, tenantId: m.tenantId }, select: { permissions: true } }),
      );
      result.push(role?.permissions ?? []);
    }
    return result;
  }

  /** Acepta una invitación dirigida a `userId`. Las invitaciones de otras personas no se encuentran. */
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

  /**
   * Pone la agenda de la persona en una sede (o la quita con null). Si la persona aún no tiene
   * agenda, se crea una: la sede necesita un recurso que la represente. Los servicios de su
   * puesto se sincronizan en la misma transacción.
   */
  private async assignLocation(
    manager: EntityManager,
    tenantId: string,
    membershipId: string,
    label: string,
    locationId: string | null,
  ): Promise<void> {
    if (locationId !== null) {
      const location = await manager.findOne(Location, { where: { id: locationId, tenantId, active: true } });
      if (!location) throw new DomainError('LOCATION_NOT_FOUND', 'That location does not exist or is inactive', 422);
    }

    const agenda = await manager.findOne(Resource, { where: { tenantId, membershipId, type: 'staff' } });
    if (agenda) {
      await manager.update(Resource, { id: agenda.id, tenantId }, { locationId });
    } else if (locationId !== null) {
      await manager.insert(Resource, {
        id: randomUUID(),
        tenantId,
        type: 'staff',
        name: label,
        membershipId,
        locationId,
        acceptsBookings: true,
        active: true,
        timezone: null,
        color: null,
      });
    }
    await syncMembership(manager, tenantId, membershipId);
  }

  private async usersById(ids: string[]): Promise<Map<string, User>> {
    if (ids.length === 0) return new Map();
    const users = await this.db.global((manager) =>
      manager.find(User, { where: { id: In(ids) } }),
    );
    return new Map(users.map((u) => [u.id, u]));
  }
}
