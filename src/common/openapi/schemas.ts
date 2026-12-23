import { z } from 'zod';

/**
 * Formas de respuesta publicadas en el documento OpenAPI. Cada una refleja la vista
 * que devuelve su servicio; mantén ambas sincronizadas cuando cambie una vista.
 */
const uuid = z.uuid();
const instant = z.iso.datetime();
const nullableText = z.string().nullable();
const permission = z.string();

export const ApiErrorSchema = z.object({
  statusCode: z.number().int(),
  errorCode: z.string().describe('Stable, machine-readable code. Branch on this, not on message.'),
  message: z.string(),
  details: z.array(z.string()).optional().describe('Present for VALIDATION_FAILED: one entry per failed rule.'),
});

export const PublicUserSchema = z.object({ id: uuid, email: z.string(), name: z.string() });

export const TokenPairSchema = z.object({
  accessToken: z.string().describe('JWT, HS256, valid for 15 minutes.'),
  expiresIn: z.number().int().describe('Seconds until the access token expires.'),
  refreshToken: z.string().describe('Single use: it is replaced on every refresh.'),
});

export const SessionSchema = TokenPairSchema.extend({ user: PublicUserSchema });

export const MyMembershipSchema = z.object({
  id: uuid,
  tenantId: uuid,
  tenantSlug: z.string(),
  tenantName: z.string(),
  tenantStatus: z.enum(['active', 'suspended', 'deleted']),
  jobTitle: nullableText,
  status: z.enum(['invited', 'active', 'disabled']),
  permissions: z.array(z.string()).describe('Permisos de su puesto; vacío si la membresía no está activa.'),
});

export const MeSchema = z.object({
  user: PublicUserSchema,
  memberships: z.array(MyMembershipSchema),
  isPlatformAdmin: z.boolean().describe('Solo true para quien administra la plataforma (PLATFORM_ADMIN_EMAILS).'),
});

export const TenantSchema = z.object({
  id: uuid,
  slug: z.string(),
  name: z.string(),
  timezone: z.string().describe('IANA zone, e.g. America/Argentina/Buenos_Aires.'),
  locale: z.string(),
  currency: z.string(),
  status: z.enum(['active', 'suspended', 'deleted']),
});

export const SettingsSchema = z.object({
  minLeadMinutes: z.number().int(),
  maxAdvanceDays: z.number().int(),
  cancelFreeUntilHours: z.number().int(),
  rescheduleFreeUntilHours: z.number().int(),
  maxActiveBookingsPerCustomer: z.number().int(),
  autoConfirm: z.boolean().describe('Si false, cada reserva espera la confirmación de la empresa.'),
  holdMinutes: z.number().int(),
  slotGranularityMinutes: z.number().int(),
  requireCustomerPhone: z.boolean().describe('Si true, la reserva exige el WhatsApp del cliente.'),
  paymentHolder: nullableText.describe('Titular de la cuenta para transferencias.'),
  paymentAccount: nullableText,
  paymentAlias: nullableText,
  whatsappPhone: z.string().nullable().describe('WhatsApp de la empresa en E.164, donde el cliente envía el comprobante.'),
});

export const MemberSchema = z.object({
  id: uuid,
  userId: uuid,
  name: z.string(),
  email: z.string(),
  roleId: uuid,
  roleName: z.string(),
  jobTitle: nullableText,
  status: z.enum(['invited', 'active', 'disabled']),
  locationId: uuid.nullable().describe('Sede de la agenda de la persona; null si no tiene sede.'),
  serviceIds: z.array(uuid).describe('Servicios que hace por su puesto.'),
});

export const AdminTenantSchema = z.object({
  id: uuid,
  slug: z.string(),
  name: z.string(),
  status: z.enum(['active', 'suspended', 'deleted']),
  timezone: z.string(),
  locations: z.number().int(),
  members: z.number().int(),
});

export const AdminTenantDetailSchema = AdminTenantSchema.extend({
  sedes: z.array(
    z.object({ id: uuid, name: z.string(), timezone: z.string(), active: z.boolean(), suspended: z.boolean() }),
  ),
  personas: z.array(
    z.object({
      membershipId: uuid,
      userId: uuid,
      name: z.string(),
      email: z.string(),
      role: z.string(),
      status: z.enum(['invited', 'active', 'disabled']),
    }),
  ),
});

export const AdminUserSchema = z.object({
  id: uuid,
  email: z.string(),
  name: z.string(),
  disabled: z.boolean(),
  createdAt: instant,
});

export const RoleSchema = z.object({
  id: uuid,
  name: z.string(),
  permissions: z.array(permission).describe('Owner has all of them. Other roles can only have bookings.read.own and bookings.confirm.own.'),
  serviceIds: z.array(uuid).describe('Services this role performs. Its people are linked to them automatically.'),
  system: z.boolean().describe('Seeded roles (Owner, Employee) cannot be deleted; Owner cannot be edited.'),
});

export const ResourceSchema = z.object({
  id: uuid,
  type: z.enum(['staff', 'room', 'court', 'equipment']),
  name: z.string(),
  membershipId: uuid.nullable(),
  locationId: uuid.nullable(),
  acceptsBookings: z.boolean(),
  active: z.boolean(),
  timezone: nullableText.describe('Overrides the location and business zone when set.'),
  color: nullableText,
  services: z.array(
    z.object({
      serviceId: uuid,
      durationOverrideMinutes: z.number().int().nullable(),
      priceOverrideCents: z.number().int().nullable(),
    }),
  ),
});

export const ServiceSchema = z.object({
  id: uuid,
  name: z.string(),
  category: z.string().nullable(),
  durationMinutes: z.number().int(),
  priceCents: z.number().int().describe('Integer cents. 1250000 = 12.500,00 ARS.'),
  currency: z.string(),
  bufferBeforeMinutes: z.number().int(),
  bufferAfterMinutes: z.number().int(),
  active: z.boolean(),
  requiresPayment: z.boolean(),
});

export const WorkingBlockSchema = z.object({
  weekday: z.number().int().min(1).max(7).describe('ISO weekday: 1 = Monday ... 7 = Sunday.'),
  start: z.string().describe('Local time, HH:MM.'),
  end: z.string().describe('Local time, HH:MM. 24:00 is the end of the day.'),
});

export const ExceptionSchema = z.object({
  id: uuid,
  resourceId: uuid.nullable().describe('null = the whole business.'),
  kind: z.enum(['vacation', 'holiday', 'block', 'extra_hours']),
  startsAt: instant,
  endsAt: instant,
  reason: nullableText,
});

export const CustomerSchema = z.object({
  id: uuid,
  name: z.string(),
  email: nullableText,
  phone: nullableText,
  notes: nullableText,
});

export const LocationSchema = z.object({
  id: uuid,
  name: z.string(),
  timezone: z.string(),
  active: z.boolean(),
});

export const PublicLocationSchema = z.object({ id: uuid, name: z.string(), timezone: z.string() });

export const PublicCatalogSchema = z.object({
  tenant: z.object({
    name: z.string(),
    slug: z.string(),
    timezone: z.string(),
    currency: z.string(),
    locale: z.string(),
    requireCustomerPhone: z.boolean(),
    payment: z.object({
      holder: nullableText,
      account: nullableText,
      alias: nullableText,
      whatsappPhone: nullableText,
    }),
  }),
  services: z.array(
    z.object({
      id: uuid,
      name: z.string(),
      category: nullableText,
      durationMinutes: z.number().int(),
      priceCents: z.number().int(),
      currency: z.string(),
      requiresPayment: z.boolean().describe('Si true, la reserva queda pendiente hasta que llegue el comprobante de pago.'),
    }),
  ),
  resources: z.array(
    z.object({
      id: uuid,
      name: z.string(),
      type: z.string(),
      color: z.string().nullable(),
      locationId: uuid.nullable(),
      serviceIds: z.array(uuid),
    }),
  ),
});

export const SlotSchema = z.object({
  resourceId: uuid,
  startsAt: instant,
  endsAt: instant,
  timezone: z.string().describe('The zone the business reads this slot in.'),
  localDate: z.string().describe('YYYY-MM-DD in that zone.'),
  localTime: z.string().describe('HH:MM in that zone.'),
});

export const AvailabilitySchema = z.object({ slots: z.array(SlotSchema) });

export const BookingSchema = z.object({
  id: uuid,
  status: z.enum(['hold', 'pending', 'confirmed', 'completed', 'cancelled', 'no_show', 'expired']),
  resourceId: uuid,
  serviceId: uuid,
  customerId: uuid,
  customerName: nullableText,
  customerPhone: z
    .string()
    .nullable()
    .optional()
    .describe('WhatsApp del cliente. Solo lo ven quienes gestionan o confirman la reserva.'),
  startsAt: instant,
  endsAt: instant,
  holdExpiresAt: instant.nullable(),
  durationMinutes: z.number().int(),
  priceCents: z.number().int(),
  currency: z.string(),
  notes: nullableText,
  source: z.enum(['public', 'staff']),
  rescheduledFromId: uuid.nullable(),
  cancelReason: nullableText,
  lateCancellation: z.boolean(),
});

export const CreatedBookingSchema = z.object({
  booking: BookingSchema,
  manageToken: z
    .string()
    .nullable()
    .describe('Returned once, at creation. Send it as X-Booking-Token. Null on an idempotent replay.'),
});

export const CalendarSchema = z.object({
  resources: z.array(
    z.object({ id: uuid, name: z.string(), type: z.string(), membershipId: uuid.nullable() }),
  ),
  bookings: z.array(BookingSchema),
});

export const MetricsSchema = z.object({
  from: instant,
  to: instant,
  counts: z.record(z.string(), z.number().int()).describe('Bookings per status in the window.'),
  bookedMinutes: z.number().int(),
  openMinutes: z.number().int(),
  occupancy: z.number().min(0).max(1),
  cancellationRate: z.number().min(0).max(1),
  noShowRate: z.number().min(0).max(1),
  resources: z.array(
    z.object({
      resourceId: uuid,
      name: z.string(),
      type: z.string(),
      openMinutes: z.number().int(),
      bookedMinutes: z.number().int(),
      occupancy: z.number().min(0).max(1),
    }),
  ),
});

/** Cada forma de respuesta con nombre, publicada una sola vez en components/schemas. */
export const RESPONSE_SCHEMAS = {
  ApiError: ApiErrorSchema,
  PublicUser: PublicUserSchema,
  TokenPair: TokenPairSchema,
  Session: SessionSchema,
  MyMembership: MyMembershipSchema,
  Me: MeSchema,
  Tenant: TenantSchema,
  Settings: SettingsSchema,
  Member: MemberSchema,
  AdminTenant: AdminTenantSchema,
  AdminTenantDetail: AdminTenantDetailSchema,
  AdminUser: AdminUserSchema,
  Role: RoleSchema,
  Resource: ResourceSchema,
  Service: ServiceSchema,
  WorkingBlock: WorkingBlockSchema,
  Exception: ExceptionSchema,
  Customer: CustomerSchema,
  Location: LocationSchema,
  PublicLocation: PublicLocationSchema,
  PublicCatalog: PublicCatalogSchema,
  Slot: SlotSchema,
  Availability: AvailabilitySchema,
  Booking: BookingSchema,
  CreatedBooking: CreatedBookingSchema,
  Calendar: CalendarSchema,
  Metrics: MetricsSchema,
} as const;
