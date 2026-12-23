import { Injectable, NotFoundException } from '@nestjs/common';
import { AuthorizationService } from '@nestjs/authorization';
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { Between, In, type EntityManager } from 'typeorm';
import type { User } from '../identity/user.entity.js';
import { DatabaseContext } from '../database/database-context.js';
import { isPgError, PG_EXCLUSION_VIOLATION, PG_UNIQUE_VIOLATION } from '../database/pg-errors.js';
import { DomainError } from '../common/errors/domain.error.js';
import { normalizarTelefonoWhatsApp } from '../common/validators/phone.js';
import { AuditService } from '../audit/audit.service.js';
import { OutboxService, type OutboxType } from '../outbox/outbox.service.js';
import { Tenant } from '../tenants/tenant.entity.js';
import { TenantSettings } from '../tenants/tenant-settings.entity.js';
import { BookableService } from '../services/bookable-service.entity.js';
import { ResourceService } from '../resources/resource-service.entity.js';
import { Resource } from '../resources/resource.entity.js';
import { Customer } from '../customers/customer.entity.js';
import { TenantPolicy, type BookingReadScope } from '../tenancy/tenant.policy.js';
import { loadResourceInputs } from '../availability/resource-inputs.js';
import { zoneOf } from '../locations/zone.js';
import { suspendedLocationIds } from '../locations/suspended-locations.js';
import { findSlots } from '../availability/engine/slots.js';
import { Booking, type BookingSource } from './booking.entity.js';
import { canTransition, type BookingStatus } from './booking-state.js';
import type { CustomerDetails, Cancel, PublicBooking, Reschedule, StaffBooking } from './bookings.schemas.js';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

export interface BookingView {
  id: string;
  status: BookingStatus;
  resourceId: string;
  serviceId: string;
  customerId: string;
  customerName: string | null;
  /** Solo en las respuestas de la agenda del personal. */
  customerPhone?: string | null;
  startsAt: string;
  endsAt: string;
  holdExpiresAt: string | null;
  durationMinutes: number;
  priceCents: number;
  currency: string;
  notes: string | null;
  source: BookingSource;
  rescheduledFromId: string | null;
  cancelReason: string | null;
  lateCancellation: boolean;
}

/** `manageToken` se devuelve una sola vez, al crear. Es null en una repetición idempotente. */
export interface CreatedBooking {
  booking: BookingView;
  manageToken: string | null;
}

interface Reservation {
  tenantId: string;
  resourceId: string;
  serviceId: string;
  customerId: string;
  startMs: number;
  status: 'hold' | 'pending' | 'confirmed';
  holdExpiresAt: Date | null;
  source: BookingSource;
  actorId: string | null;
  notes: string | null;
  tokenHash: string | null;
  idempotencyKey: string | null;
  rescheduledFromId: string | null;
  excludeBookingId?: string;
  /** Qué mensaje enviar para esta reserva una vez creada (ninguno para las retenciones). */
  notify?: OutboxType;
  previous?: { bookingId: string; startsAt: Date; endsAt: Date };
}

interface Loaded {
  tenant: Tenant;
  settings: TenantSettings;
  service: BookableService;
  resource: Resource;
  link: ResourceService;
  zone: string;
  durationMinutes: number;
  priceCents: number;
}

export function generateManageToken(): { token: string; hash: string } {
  const token = randomBytes(32).toString('base64url');
  return { token, hash: hashToken(token) };
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function tokenMatches(storedHash: string | null, presented: string | undefined): boolean {
  if (!storedHash || !presented) return false;
  const a = Buffer.from(hashToken(presented), 'hex');
  const b = Buffer.from(storedHash, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Sin teléfono no hay WhatsApp: se exige si el negocio lo pide o si el servicio cobra por adelantado. */
function assertPhoneRule(loaded: Pick<Loaded, 'settings' | 'service'>, phone: string | undefined): void {
  if (!phone && (loaded.settings.requireCustomerPhone || loaded.service.requiresPayment)) {
    throw new DomainError('PHONE_REQUIRED', 'Necesitamos tu número de WhatsApp para confirmar la reserva', 422);
  }
}

@Injectable()
export class BookingsService {
  constructor(
    private readonly db: DatabaseContext,
    private readonly audit: AuditService,
    private readonly authorization: AuthorizationService,
    private readonly outbox: OutboxService,
  ) {}

  // ---- público (cliente anónimo, identificado por el token de gestión) ---------

  /** Crea una retención: el horario se guarda durante `holdMinutes` y luego el cliente confirma. */
  async holdForClient(
    tenantId: string,
    input: PublicBooking,
    idempotencyKey: string | undefined,
  ): Promise<CreatedBooking> {
    if (idempotencyKey) {
      const replay = await this.replayIfKnown(tenantId, idempotencyKey);
      if (replay) return replay;
    }

    try {
      return await this.db.withTenant(tenantId, async (manager) => {
        const loaded = await this.load(manager, tenantId, input.serviceId, input.resourceId);
        assertPhoneRule(loaded, input.customer.phone);
        const { token, hash } = generateManageToken();
        const now = new Date();
        const customerId = await this.upsertCustomer(manager, tenantId, input.customer);

        const booking = await this.reserve(manager, loaded, {
          tenantId,
          resourceId: input.resourceId,
          serviceId: input.serviceId,
          customerId,
          startMs: Date.parse(input.startsAt),
          status: 'hold',
          holdExpiresAt: new Date(now.getTime() + loaded.settings.holdMinutes * MINUTE),
          source: 'public',
          actorId: null,
          notes: input.notes ?? null,
          tokenHash: hash,
          idempotencyKey: idempotencyKey ?? null,
          rescheduledFromId: null,
        });
        return { booking: await this.view(manager, booking), manageToken: token };
      });
    } catch (error) {
      if (idempotencyKey && isPgError(error, PG_UNIQUE_VIOLATION)) {
        const replay = await this.replayIfKnown(tenantId, idempotencyKey);
        if (replay) return replay;
      }
      throw this.slotError(error);
    }
  }

  /** El cliente acepta la retención. Pasa a confirmada, o a pendiente si el negocio confirma a mano. */
  async confirmForClient(tenantId: string, bookingId: string, token: string | undefined): Promise<BookingView> {
    return this.db.withTenant(tenantId, async (manager) => {
      const booking = await this.findForClient(manager, tenantId, bookingId, token);
      const settings = await manager.findOneByOrFail(TenantSettings, { tenantId });
      const now = new Date();

      if (booking.status === 'expired') {
        throw new DomainError('HOLD_EXPIRED', 'The reservation hold has expired. Choose the time again.', 422);
      }
      if (booking.status === 'hold' && (!booking.holdExpiresAt || booking.holdExpiresAt <= now)) {
        await this.transition(manager, booking, 'expired', null, 'hold_expired', {});
        throw new DomainError('HOLD_EXPIRED', 'The reservation hold has expired. Choose the time again.', 422);
      }
      const service = await manager.findOneByOrFail(BookableService, { id: booking.serviceId, tenantId });
      // Un servicio que pide pago nunca se confirma solo: queda pendiente hasta que llegue el comprobante.
      const target: BookingStatus = settings.autoConfirm && !service.requiresPayment ? 'confirmed' : 'pending';
      await this.transition(manager, booking, target, null, 'confirm', {}, {
        announce: target === 'pending' && service.requiresPayment ? 'booking.payment_requested' : undefined,
      });
      return this.view(manager, booking);
    });
  }

  async cancelForClient(
    tenantId: string,
    bookingId: string,
    token: string | undefined,
    input: Cancel,
  ): Promise<BookingView> {
    return this.db.withTenant(tenantId, async (manager) => {
      const booking = await this.findForClient(manager, tenantId, bookingId, token);
      const settings = await manager.findOneByOrFail(TenantSettings, { tenantId });
      const now = new Date();
      const windowOpen = booking.startsAt.getTime() - settings.cancelFreeUntilHours * 60 * MINUTE > now.getTime();
      if (!windowOpen) {
        throw new DomainError(
          'CANCELLATION_WINDOW_CLOSED',
          `Cancellations are free until ${settings.cancelFreeUntilHours} hours before the appointment`,
          422,
        );
      }
      await this.transition(manager, booking, 'cancelled', null, 'cancel', {
        cancelReason: input.reason ?? null,
        cancelledBy: null,
      });
      return this.view(manager, booking);
    });
  }

  /** Mueve una reserva abierta a un nuevo horario de inicio. El horario anterior se libera en la misma transacción. */
  async rescheduleForClient(
    tenantId: string,
    bookingId: string,
    token: string | undefined,
    input: Reschedule,
  ): Promise<CreatedBooking> {
    return this.db.withTenant(tenantId, async (manager) => {
      const booking = await this.findForClient(manager, tenantId, bookingId, token);
      const settings = await manager.findOneByOrFail(TenantSettings, { tenantId });
      const now = new Date();
      const windowOpen = booking.startsAt.getTime() - settings.rescheduleFreeUntilHours * 60 * MINUTE > now.getTime();
      if (!windowOpen) {
        throw new DomainError(
          'RESCHEDULE_WINDOW_CLOSED',
          `Changes are free until ${settings.rescheduleFreeUntilHours} hours before the appointment`,
          422,
        );
      }
      return this.move(manager, tenantId, booking, input.startsAt, null, settings.autoConfirm);
    }).catch((error: unknown) => {
      throw this.slotError(error);
    });
  }

  async getForClient(tenantId: string, bookingId: string, token: string | undefined): Promise<BookingView> {
    return this.db.withTenant(tenantId, async (manager) => {
      const booking = await this.findForClient(manager, tenantId, bookingId, token);
      return this.view(manager, booking);
    });
  }

  // ---- personal ---------------------------------------------------------------

  async list(
    tenantId: string,
    scope: BookingReadScope,
    query: { from: string; to: string; resourceId?: string },
  ): Promise<BookingView[]> {
    return this.db.withTenant(tenantId, async (manager) => {
      const resourceIds = await this.visibleResourceIds(manager, tenantId, scope, query.resourceId);
      if (resourceIds.length === 0) return [];
      const rows = await manager.find(Booking, {
        where: {
          tenantId,
          resourceId: In(resourceIds),
          startsAt: Between(new Date(query.from), new Date(Date.parse(query.to) - 1)),
        },
        order: { startsAt: 'ASC' },
      });
      return this.viewsWithCustomers(manager, rows, scope.contact);
    });
  }

  async getForStaff(
    tenantId: string,
    scope: BookingReadScope,
    bookingId: string,
  ): Promise<BookingView> {
    return this.db.withTenant(tenantId, async (manager) => {
      const booking = await manager.findOne(Booking, { where: { id: bookingId, tenantId } });
      if (!booking) throw new NotFoundException('Booking not found');
      const visible = await this.visibleResourceIds(manager, tenantId, scope, booking.resourceId);
      if (visible.length === 0) throw new NotFoundException('Booking not found');
      return (await this.viewsWithCustomers(manager, [booking], scope.contact))[0]!;
    });
  }

  async createForStaff(user: User, tenantId: string, input: StaffBooking): Promise<BookingView> {
    await this.authorization.authorize(TenantPolicy, 'canManageBooking', user, tenantId, input.resourceId);
    try {
      return await this.db.withTenant(
        tenantId,
        async (manager) => {
          const loaded = await this.load(manager, tenantId, input.serviceId, input.resourceId);
          if (input.customer) assertPhoneRule(loaded, input.customer.phone);
          const customerId =
            input.customerId !== undefined
              ? await this.verificarClienteAlcanzable(manager, tenantId, input.customerId)
              : await this.upsertCustomer(manager, tenantId, input.customer!);
          const booking = await this.reserve(manager, loaded, {
            tenantId,
            resourceId: input.resourceId,
            serviceId: input.serviceId,
            customerId,
            startMs: Date.parse(input.startsAt),
            status: input.status,
            holdExpiresAt: null,
            source: 'staff',
            actorId: user.id,
            notes: input.notes ?? null,
            tokenHash: null,
            idempotencyKey: null,
            rescheduledFromId: null,
          });
          return this.view(manager, booking, true);
        },
        user.id,
      );
    } catch (error) {
      throw this.slotError(error);
    }
  }

  async confirmForStaff(user: User, tenantId: string, bookingId: string): Promise<BookingView> {
    return this.staffAction(
      user,
      tenantId,
      bookingId,
      async (manager, booking) => {
        await this.transition(manager, booking, 'confirmed', user.id, 'confirm', {});
      },
      'confirm',
    );
  }

  async cancelForStaff(user: User, tenantId: string, bookingId: string, input: Cancel): Promise<BookingView> {
    return this.staffAction(user, tenantId, bookingId, async (manager, booking, settings) => {
      const now = new Date();
      // El personal puede cancelar tarde; la reserva registra que fue una cancelación tardía.
      const late = booking.startsAt.getTime() - settings.cancelFreeUntilHours * 60 * MINUTE <= now.getTime();
      await this.transition(manager, booking, 'cancelled', user.id, 'cancel', {
        cancelReason: input.reason ?? null,
        cancelledBy: user.id,
        lateCancellation: late,
      });
    });
  }

  async completeForStaff(user: User, tenantId: string, bookingId: string): Promise<BookingView> {
    return this.staffAction(user, tenantId, bookingId, async (manager, booking) => {
      if (booking.startsAt.getTime() > Date.now()) {
        throw new DomainError('TOO_EARLY', 'An appointment can be completed only after it starts', 422);
      }
      await this.transition(manager, booking, 'completed', user.id, 'complete', {});
    });
  }

  async noShowForStaff(user: User, tenantId: string, bookingId: string): Promise<BookingView> {
    return this.staffAction(user, tenantId, bookingId, async (manager, booking) => {
      if (booking.startsAt.getTime() > Date.now()) {
        throw new DomainError('TOO_EARLY', 'A no-show can be recorded only after the appointment starts', 422);
      }
      await this.transition(manager, booking, 'no_show', user.id, 'no_show', {});
    });
  }

  async rescheduleForStaff(user: User, tenantId: string, bookingId: string, input: Reschedule): Promise<BookingView> {
    const booking = await this.loadBookingRow(tenantId, bookingId);
    await this.authorization.authorize(TenantPolicy, 'canManageBooking', user, tenantId, booking.resourceId);
    try {
      const moved = await this.db.withTenant(
        tenantId,
        async (manager) => {
          const current = await this.lockBooking(manager, tenantId, bookingId);
          const settings = await manager.findOneByOrFail(TenantSettings, { tenantId });
          return this.move(manager, tenantId, current, input.startsAt, user.id, settings.autoConfirm, true);
        },
        user.id,
      );
      return moved.booking;
    } catch (error) {
      throw this.slotError(error);
    }
  }

  // ---- maquinaria compartida -------------------------------------------------

  /** Ejecuta un cambio de estado en una reserva que quien llama puede gestionar, con la fila bloqueada. */
  private async staffAction(
    user: User,
    tenantId: string,
    bookingId: string,
    change: (manager: EntityManager, booking: Booking, settings: TenantSettings) => Promise<void>,
    capability: 'manage' | 'confirm' = 'manage',
  ): Promise<BookingView> {
    const row = await this.loadBookingRow(tenantId, bookingId);
    const method = capability === 'confirm' ? 'canConfirmBooking' : 'canManageBooking';
    await this.authorization.authorize(TenantPolicy, method, user, tenantId, row.resourceId);
    return this.db.withTenant(
      tenantId,
      async (manager) => {
        const booking = await this.lockBooking(manager, tenantId, bookingId);
        const settings = await manager.findOneByOrFail(TenantSettings, { tenantId });
        await change(manager, booking, settings);
        return this.view(manager, booking, true);
      },
      user.id,
    );
  }

  /**
   * Cancela la reserva actual y reserva el nuevo horario, en una sola transacción.
   * El nuevo horario se verifica exactamente igual que una reserva nueva.
   */
  private async move(
    manager: EntityManager,
    tenantId: string,
    current: Booking,
    startsAt: string,
    actorId: string | null,
    autoConfirm: boolean,
    contact = false,
  ): Promise<CreatedBooking> {
    if (!['pending', 'confirmed', 'hold'].includes(current.status)) {
      throw new DomainError('INVALID_TRANSITION', `A ${current.status} booking cannot be moved`, 422);
    }
    const loaded = await this.load(manager, tenantId, current.serviceId, current.resourceId);
    await this.transition(manager, current, 'cancelled', actorId, 'reschedule_out', {
      cancelReason: 'rescheduled',
      cancelledBy: actorId,
    });

    const { token, hash } = generateManageToken();
    const booking = await this.reserve(manager, loaded, {
      tenantId,
      resourceId: current.resourceId,
      serviceId: current.serviceId,
      customerId: current.customerId,
      startMs: Date.parse(startsAt),
      status: autoConfirm && !loaded.service.requiresPayment ? 'confirmed' : 'pending',
      holdExpiresAt: null,
      source: current.source,
      actorId,
      notes: current.notes,
      tokenHash: hash,
      idempotencyKey: null,
      rescheduledFromId: current.id,
      notify: loaded.service.requiresPayment ? undefined : 'booking.rescheduled',
      previous: { bookingId: current.id, startsAt: current.startsAt, endsAt: current.endsAt },
    });
    return { booking: await this.view(manager, booking, contact), manageToken: token };
  }

  /**
   * El único lugar donde se crea una reserva. Todas las reglas se ejecutan aquí,
   * dentro de la transacción de quien llama: el horario sigue libre según las reglas
   * del motor, el cliente está por debajo de su límite y la restricción de exclusión
   * tiene la última palabra.
   */
  private async reserve(manager: EntityManager, loaded: Loaded, r: Reservation): Promise<Booking> {
    const now = new Date();
    const startMs = r.startMs;
    const endMs = startMs + loaded.durationMinutes * MINUTE;

    if (Number.isNaN(startMs)) throw new DomainError('INVALID_START', 'Invalid start time', 422);

    // Las retenciones vencidas siguen en la tabla hasta que se barren: se liberan antes de verificar.
    await this.expireStaleHolds(manager, r.tenantId, r.resourceId);
    await this.assertSlotIsBookable(manager, loaded, startMs, now, r.excludeBookingId);
    await this.assertCustomerUnderLimit(manager, loaded.settings, r.customerId);

    const id = randomUUID();
    const bufferBefore = loaded.service.bufferBeforeMinutes * MINUTE;
    const bufferAfter = loaded.service.bufferAfterMinutes * MINUTE;
    await manager.query(
      `INSERT INTO bookings (
         id, tenant_id, resource_id, service_id, customer_id, status,
         starts_at, ends_at, blocked_period, hold_expires_at,
         duration_minutes, price_cents, currency, notes, source,
         created_by, rescheduled_from_id, idempotency_key, manage_token_hash
       ) VALUES (
         $1, $2, $3, $4, $5, $6,
         $7, $8, tstzrange($9, $10, '[)'), $11,
         $12, $13, $14, $15, $16,
         $17, $18, $19, $20
       )`,
      [
        id,
        r.tenantId,
        r.resourceId,
        r.serviceId,
        r.customerId,
        r.status,
        new Date(startMs),
        new Date(endMs),
        new Date(startMs - bufferBefore),
        new Date(endMs + bufferAfter),
        r.holdExpiresAt,
        loaded.durationMinutes,
        loaded.priceCents,
        loaded.service.currency,
        r.notes,
        r.source,
        r.actorId,
        r.rescheduledFromId,
        r.idempotencyKey,
        r.tokenHash,
      ],
    );

    await this.event(manager, r.tenantId, id, r.actorId, r.status === 'hold' ? 'hold' : 'create', null, r.status, {
      startsAt: new Date(startMs).toISOString(),
    });

    const notify: OutboxType | undefined =
      r.notify ??
      (r.status === 'confirmed'
        ? 'booking.confirmed'
        : r.status === 'pending'
          ? loaded.service.requiresPayment
            ? 'booking.payment_requested'
            : 'booking.requested'
          : undefined);
    if (notify && r.status !== 'hold') {
      await this.outbox.record(manager, {
        tenantId: r.tenantId,
        type: notify,
        bookingId: id,
        payload: {
          startsAt: new Date(startMs).toISOString(),
          endsAt: new Date(endMs).toISOString(),
          ...(r.previous && {
            previousBookingId: r.previous.bookingId,
            previousStartsAt: r.previous.startsAt.toISOString(),
            previousEndsAt: r.previous.endsAt.toISOString(),
          }),
        },
      });
    }
    return manager.findOneByOrFail(Booking, { id, tenantId: r.tenantId });
  }

  private async assertSlotIsBookable(
    manager: EntityManager,
    loaded: Loaded,
    startMs: number,
    now: Date,
    excludeBookingId?: string,
  ): Promise<void> {
    const inputs = await loadResourceInputs(manager, {
      tenantId: loaded.resource.tenantId,
      resourceId: loaded.resource.id,
      zone: loaded.zone,
      from: startMs - DAY,
      to: startMs + DAY,
      now: now.getTime(),
      excludeBookingId,
    });
    const found = findSlots({
      zone: loaded.zone,
      from: startMs,
      to: startMs + MINUTE,
      now: now.getTime(),
      ...inputs,
      durationMinutes: loaded.durationMinutes,
      bufferBeforeMinutes: loaded.service.bufferBeforeMinutes,
      bufferAfterMinutes: loaded.service.bufferAfterMinutes,
      granularityMinutes: loaded.settings.slotGranularityMinutes,
      minLeadMinutes: loaded.settings.minLeadMinutes,
      maxAdvanceDays: loaded.settings.maxAdvanceDays,
    });
    if (!found.some((slot) => slot.start === startMs)) {
      throw new DomainError('SLOT_UNAVAILABLE', 'That time is not available', 409);
    }
  }

  private async assertCustomerUnderLimit(
    manager: EntityManager,
    settings: TenantSettings,
    customerId: string,
  ): Promise<void> {
    // Se bloquea la fila del cliente: dos reservas simultáneas de un mismo cliente deben contarse mutuamente.
    await manager.query(`SELECT id FROM customers WHERE id = $1 FOR UPDATE`, [customerId]);
    const [{ count }] = (await manager.query(
      `SELECT count(*)::int AS count FROM bookings
        WHERE customer_id = $1 AND status IN ('hold', 'pending', 'confirmed') AND starts_at > now()`,
      [customerId],
    )) as { count: number }[];
    if (count >= settings.maxActiveBookingsPerCustomer) {
      throw new DomainError(
        'CUSTOMER_LIMIT_REACHED',
        `A customer can hold at most ${settings.maxActiveBookingsPerCustomer} upcoming bookings`,
        422,
      );
    }
  }

  private async expireStaleHolds(manager: EntityManager, tenantId: string, resourceId: string): Promise<void> {
    // UPDATE ... RETURNING vuelve del driver como [filas, cantidadFilas].
    const [expired] = (await manager.query(
      `UPDATE bookings SET status = 'expired', updated_at = now()
        WHERE tenant_id = $1 AND resource_id = $2 AND status = 'hold' AND hold_expires_at <= now()
        RETURNING id`,
      [tenantId, resourceId],
    )) as [{ id: string }[], number];
    for (const row of expired) {
      await this.event(manager, tenantId, row.id, null, 'hold_expired', 'hold', 'expired', {});
    }
  }

  private async transition(
    manager: EntityManager,
    booking: Booking,
    to: BookingStatus,
    actorId: string | null,
    action: string,
    patch: Partial<Pick<Booking, 'cancelReason' | 'cancelledBy' | 'lateCancellation'>>,
    options: { announce?: OutboxType } = {},
  ): Promise<void> {
    if (!canTransition(booking.status, to)) {
      throw new DomainError(
        'INVALID_TRANSITION',
        `A ${booking.status} booking cannot become ${to}`,
        422,
      );
    }
    const from = booking.status;
    await manager.update(Booking, { id: booking.id, tenantId: booking.tenantId }, { status: to, ...patch });
    await this.event(manager, booking.tenantId, booking.id, actorId, action, from, to, {});

    // Un movimiento cancela la reserva anterior, pero el cliente lo recibe como reprogramación, no como cancelación.
    const announce: OutboxType | null =
      options.announce ??
      (to === 'confirmed' ? 'booking.confirmed'
      : to === 'pending' ? 'booking.requested'
      : to === 'cancelled' && action !== 'reschedule_out' ? 'booking.cancelled'
      : null);
    if (announce) {
      await this.outbox.record(manager, {
        tenantId: booking.tenantId,
        type: announce,
        bookingId: booking.id,
        payload: { startsAt: booking.startsAt.toISOString(), endsAt: booking.endsAt.toISOString() },
      });
    }
    await this.audit.record(manager, {
      tenantId: booking.tenantId,
      // Los clientes anónimos actúan sin cuenta: sus cambios no llevan actor.
      actorUserId: actorId,
      entity: 'booking',
      entityId: booking.id,
      action: 'update',
      diff: { from, to, action },
    });
    booking.status = to;
    Object.assign(booking, patch);
  }

  private async event(
    manager: EntityManager,
    tenantId: string,
    bookingId: string,
    actorId: string | null,
    action: string,
    from: string | null,
    to: string,
    payload: Record<string, unknown>,
  ): Promise<void> {
    await manager.query(
      `INSERT INTO booking_events (tenant_id, booking_id, actor_user_id, action, from_status, to_status, payload)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
      [tenantId, bookingId, actorId, action, from, to, JSON.stringify(payload)],
    );
  }

  private async load(
    manager: EntityManager,
    tenantId: string,
    serviceId: string,
    resourceId: string,
  ): Promise<Loaded> {
    const tenant = await manager.findOneByOrFail(Tenant, { id: tenantId });
    const settings = await manager.findOneByOrFail(TenantSettings, { tenantId });
    const service = await manager.findOne(BookableService, { where: { id: serviceId, tenantId, active: true } });
    if (!service) throw new DomainError('SERVICE_UNAVAILABLE', 'That service is not available', 422);

    const resource = await manager.findOne(Resource, {
      where: { id: resourceId, tenantId, active: true, acceptsBookings: true },
    });
    if (!resource) throw new DomainError('RESOURCE_UNAVAILABLE', 'That resource does not take bookings', 422);
    if (resource.locationId && (await suspendedLocationIds(manager, tenantId)).has(resource.locationId)) {
      throw new DomainError('RESOURCE_UNAVAILABLE', 'That resource does not take bookings', 422);
    }

    const link = await manager.findOne(ResourceService, { where: { resourceId, serviceId, tenantId } });
    if (!link) throw new DomainError('SERVICE_NOT_OFFERED', 'That resource does not offer that service', 422);

    return {
      tenant,
      settings,
      service,
      resource,
      link,
      zone: await zoneOf(manager, resource, tenant.timezone),
      durationMinutes: link.durationOverrideMinutes ?? service.durationMinutes,
      priceCents: link.priceOverrideCents ?? service.priceCents,
    };
  }

  /** Resuelve la URL pública de un negocio a su id de inquilino. Los negocios desconocidos o suspendidos dan 404. */
  async tenantIdForSlug(slug: string): Promise<string> {
    const tenant = await this.db.global((manager) =>
      manager.findOne(Tenant, { where: { slug, status: 'active' }, select: { id: true } }),
    );
    if (!tenant) throw new NotFoundException('Business not found');
    return tenant.id;
  }

  /**
   * Las reservas reutilizan un cliente ya conocido por su correo. Se conservan su nombre
   * y su correo, pero el número de WhatsApp dado con esta reserva es al que van los recordatorios.
   */
  private async upsertCustomer(
    manager: EntityManager,
    tenantId: string,
    details: CustomerDetails,
  ): Promise<string> {
    if (details.email) {
      const existing = await manager.findOne(Customer, { where: { tenantId, email: details.email } });
      if (existing) {
        if (details.phone && existing.phone !== details.phone) {
          await manager.update(Customer, { id: existing.id, tenantId }, { phone: details.phone });
        }
        return existing.id;
      }
    }
    const id = randomUUID();
    await manager.insert(Customer, {
      id,
      tenantId,
      name: details.name,
      email: details.email ?? null,
      phone: details.phone ?? null,
      notes: null,
      userId: null,
    });
    return id;
  }

  /** El personal solo puede reservar a un cliente existente si su número de WhatsApp es utilizable. */
  private async verificarClienteAlcanzable(manager: EntityManager, tenantId: string, customerId: string): Promise<string> {
    const customer = await manager.findOneByOrFail(Customer, { id: customerId, tenantId });
    if (!customer.phone || !normalizarTelefonoWhatsApp(customer.phone)) {
      throw new DomainError(
        'CUSTOMER_WITHOUT_WHATSAPP',
        'El cliente necesita un número de WhatsApp con código de país antes de poder ser reservado',
        422,
      );
    }
    return customer.id;
  }

  private async findForClient(
    manager: EntityManager,
    tenantId: string,
    bookingId: string,
    token: string | undefined,
  ): Promise<Booking> {
    const booking = await manager
      .createQueryBuilder(Booking, 'b')
      .addSelect('b.manageTokenHash')
      .where('b.id = :id AND b.tenantId = :tenantId', { id: bookingId, tenantId })
      .setLock('pessimistic_write')
      .getOne();
    // Un token incorrecto y una reserva inexistente se ven igual desde afuera.
    if (!booking || !tokenMatches(booking.manageTokenHash, token)) {
      throw new NotFoundException('Booking not found');
    }
    return booking;
  }

  private async loadBookingRow(tenantId: string, bookingId: string): Promise<Booking> {
    const booking = await this.db.withTenant(tenantId, (manager) =>
      manager.findOne(Booking, { where: { id: bookingId, tenantId } }),
    );
    if (!booking) throw new NotFoundException('Booking not found');
    return booking;
  }

  private lockBooking(manager: EntityManager, tenantId: string, bookingId: string): Promise<Booking> {
    return manager
      .findOne(Booking, { where: { id: bookingId, tenantId }, lock: { mode: 'pessimistic_write' } })
      .then((booking) => {
        if (!booking) throw new NotFoundException('Booking not found');
        return booking;
      });
  }

  /** Recursos cuyas reservas puede ver quien llama: todos, o solo su propia agenda. */
  private async visibleResourceIds(
    manager: EntityManager,
    tenantId: string,
    scope: { all: true } | { all: false; membershipId: string },
    onlyResourceId?: string,
  ): Promise<string[]> {
    const resources = await manager.find(Resource, {
      where: scope.all ? { tenantId } : { tenantId, membershipId: scope.membershipId },
      select: { id: true },
    });
    return resources
      .map((r) => r.id)
      .filter((id) => onlyResourceId === undefined || id === onlyResourceId);
  }

  private async replayIfKnown(tenantId: string, key: string): Promise<CreatedBooking | null> {
    return this.db.withTenant(tenantId, async (manager) => {
      const existing = await manager.findOne(Booking, { where: { tenantId, idempotencyKey: key } });
      if (!existing) return null;
      return { booking: await this.view(manager, existing), manageToken: null };
    });
  }

  private async view(manager: EntityManager, booking: Booking, contact = false): Promise<BookingView> {
    return (await this.viewsWithCustomers(manager, [booking], contact))[0]!;
  }

  /**
   * `contact` agrega el teléfono del cliente: solo lo ven quienes gestionan la agenda
   * (la respuesta pública nunca lo incluye).
   */
  private async viewsWithCustomers(
    manager: EntityManager,
    bookings: Booking[],
    contact = false,
  ): Promise<BookingView[]> {
    if (bookings.length === 0) return [];
    const customers = await manager.find(Customer, {
      where: { id: In(bookings.map((b) => b.customerId)) },
      select: { id: true, name: true, phone: true },
    });
    const names = new Map(customers.map((c) => [c.id, c.name]));
    const phones = new Map(customers.map((c) => [c.id, c.phone]));
    return bookings.map((b) => ({
      id: b.id,
      status: b.status,
      resourceId: b.resourceId,
      serviceId: b.serviceId,
      customerId: b.customerId,
      customerName: names.get(b.customerId) ?? null,
      ...(contact && { customerPhone: phones.get(b.customerId) ?? null }),
      startsAt: b.startsAt.toISOString(),
      endsAt: b.endsAt.toISOString(),
      holdExpiresAt: b.holdExpiresAt?.toISOString() ?? null,
      durationMinutes: b.durationMinutes,
      priceCents: b.priceCents,
      currency: b.currency,
      notes: b.notes,
      source: b.source,
      rescheduledFromId: b.rescheduledFromId,
      cancelReason: b.cancelReason,
      lateCancellation: b.lateCancellation,
    }));
  }

  /** Convierte el rechazo de la restricción de exclusión (otra persona llegó primero) en un 409 limpio. */
  private slotError(error: unknown): unknown {
    if (isPgError(error, PG_EXCLUSION_VIOLATION)) {
      return new DomainError('SLOT_TAKEN', 'That time was just booked by someone else', 409);
    }
    return error;
  }
}

