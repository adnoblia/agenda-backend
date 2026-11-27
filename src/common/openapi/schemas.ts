import { z } from 'zod';

/**
 * Response shapes published in the OpenAPI document. Each mirrors the view its
 * service returns; keep the two in step when a view changes.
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
});

export const MeSchema = z.object({
  user: PublicUserSchema,
  memberships: z.array(MyMembershipSchema),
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
  autoConfirm: z.boolean(),
  holdMinutes: z.number().int(),
  slotGranularityMinutes: z.number().int(),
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
});

export const RoleSchema = z.object({
  id: uuid,
  name: z.string(),
  permissions: z.array(permission),
  system: z.boolean().describe('Seeded roles (Owner, Admin, ...) cannot be deleted; Owner cannot be edited.'),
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
  }),
  services: z.array(
    z.object({
      id: uuid,
      name: z.string(),
      durationMinutes: z.number().int(),
      priceCents: z.number().int(),
      currency: z.string(),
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

/** Every named response shape, published once under components/schemas. */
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
