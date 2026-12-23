import { Policy } from '@nestjs/authorization';
import { Injectable } from '@nestjs/common';
import { DatabaseContext } from '../database/database-context.js';
import { isUuid } from '../common/validators/uuid.js';
import { Membership } from '../staff/membership.entity.js';
import { Role } from '../roles/role.entity.js';
import type { Permission } from '../roles/permissions.js';
import { Resource } from '../resources/resource.entity.js';
import { Location } from '../locations/location.entity.js';
import type { User } from '../identity/user.entity.js';
import { Tenant, type TenantStatus } from '../tenants/tenant.entity.js';

interface ActiveMembership {
  id: string;
  permissions: Permission[];
  tenantStatus: TenantStatus;
}

/**
 * Responde "¿puede este usuario hacer X en este inquilino?" consultando la base de datos en
 * cada llamada. Los roles nunca se leen de los claims del token, así un cambio de rol o una
 * membresía desactivada se aplican en la siguiente solicitud.
 *
 * Las capacidades reciben primero al usuario y pueden recibir `null` para un invitado, que
 * debe ser rechazado.
 */
export type BookingReadScope =
  | { all: true; contact: boolean }
  | { all: false; membershipId: string; contact: boolean };

@Policy()
@Injectable()
export class TenantPolicy {
  constructor(private readonly db: DatabaseContext) {}

  /** Membresía activa en el inquilino, con cualquier rol. */
  async isMember(user: User | null, tenantId: string): Promise<boolean> {
    const membership = await this.activeMembership(user, tenantId);
    return membership !== null && membership.tenantStatus === 'active';
  }

  /** Membresía activa cuyo rol tiene `permission`. */
  async can(user: User | null, tenantId: string, permission: Permission): Promise<boolean> {
    const membership = await this.activeMembership(user, tenantId);
    if (!membership) return false;
    if (membership.permissions.includes(permission) === false) return false;
    return membership.tenantStatus === 'active';
  }

  /** Horarios de un recurso (ver resourceAccess). */
  async canManageSchedule(user: User | null, tenantId: string, resourceId: string): Promise<boolean> {
    return this.resourceAccess(user, tenantId, resourceId, 'schedules');
  }

  /** Reservas de un recurso: `bookings.manage.any`, o `bookings.manage.own` para la propia agenda. */
  async canManageBooking(user: User | null, tenantId: string, resourceId: string): Promise<boolean> {
    return this.resourceAccess(user, tenantId, resourceId, 'bookings');
  }

  /**
   * Confirmar una reserva: `bookings.manage.any`, o `bookings.confirm.own` sobre la propia
   * agenda. Es lo único que un puesto puede hacer sobre una reserva además de verla.
   */
  async canConfirmBooking(user: User | null, tenantId: string, resourceId: string): Promise<boolean> {
    if (!isUuid(resourceId)) return false;
    const membership = await this.activeMembership(user, tenantId);
    if (!membership || membership.tenantStatus !== 'active') return false;
    if (membership.permissions.includes('bookings.manage.any')) return true;
    if (!membership.permissions.includes('bookings.confirm.own')) return false;
    return this.ownsResource(user, tenantId, resourceId, membership.id);
  }

  /**
   * Qué reservas puede leer un miembro del personal: todas con `bookings.read.any`,
   * solo su propia agenda con `bookings.read.own`, y si no, ninguna.
   * `contact` indica si además ve el teléfono del cliente: lo ven quienes gestionan o
   * confirman esas reservas, no quien solo las mira.
   */
  async bookingReadScope(
    user: User | null,
    tenantId: string,
  ): Promise<BookingReadScope | null> {
    const membership = await this.activeMembership(user, tenantId);
    if (!membership || membership.tenantStatus !== 'active') return null;
    const { permissions } = membership;
    if (permissions.includes('bookings.read.any')) {
      return { all: true, contact: permissions.includes('bookings.manage.any') };
    }
    if (permissions.includes('bookings.read.own')) {
      return {
        all: false,
        membershipId: membership.id,
        contact: permissions.includes('bookings.confirm.own'),
      };
    }
    return null;
  }

  /**
   * `<area>.manage.any` cubre todos los recursos; `<area>.manage.own` cubre solo
   * el recurso vinculado a la propia membresía de quien llama.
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
    return this.ownsResource(user, tenantId, resourceId, membership.id);
  }

  /** El recurso es la agenda vinculada a esa membresía. */
  private async ownsResource(
    user: User | null,
    tenantId: string,
    resourceId: string,
    membershipId: string,
  ): Promise<boolean> {
    const owner = await this.db.withTenant(
      tenantId,
      (manager) =>
        manager.findOne(Resource, {
          where: { id: resourceId, tenantId },
          select: { membershipId: true },
        }),
      user?.id,
    );
    return owner !== null && owner.membershipId === membershipId;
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

        // Una persona cuya agenda está en una sede suspendida no atiende hasta que se reactive la sede.
        const enSedeSuspendida = await manager
          .createQueryBuilder(Resource, 'r')
          .innerJoin(Location, 'l', 'l.id = r.locationId')
          .where('r.tenantId = :tenantId', { tenantId })
          .andWhere('r.membershipId = :membershipId', { membershipId: membership.id })
          .andWhere('l.suspendedAt IS NOT NULL')
          .getCount();
        if (enSedeSuspendida > 0) return null;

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
