/**
 * The permissions a tenant can combine into roles. The catalogue is fixed in
 * code; what each business does with it (which roles exist, who holds them)
 * is configured at run time.
 *
 * "own" means: only the resource linked to the caller's own membership
 * (their agenda, their bookings). "any" means every resource of the tenant.
 */
export const PERMISSIONS = [
  'tenant.settings.manage',
  'tenant.account.manage',
  'staff.manage',
  'roles.manage',
  'resources.manage',
  'services.manage',
  'schedules.manage.any',
  'schedules.manage.own',
  'bookings.read.any',
  'bookings.read.own',
  'bookings.manage.any',
  'bookings.manage.own',
  'customers.read',
  'customers.manage',
  'reports.read',
  'payments.manage',
] as const;

export type Permission = (typeof PERMISSIONS)[number];

export interface SystemRoleDefinition {
  systemKey: string;
  name: string;
  permissions: readonly Permission[];
}

/**
 * Roles seeded for every new tenant. The owner keeps every permission and
 * cannot be edited, so a business can never lock itself out. The other
 * seeded roles are ordinary roles: the owner can change or delete them.
 */
export const SEEDED_ROLES: readonly SystemRoleDefinition[] = [
  { systemKey: 'owner', name: 'Owner', permissions: PERMISSIONS },
  {
    systemKey: 'admin',
    name: 'Admin',
    permissions: PERMISSIONS.filter((p) => p !== 'payments.manage'),
  },
  {
    systemKey: 'professional',
    name: 'Profesional',
    permissions: [
      'schedules.manage.own',
      'bookings.read.own',
      'bookings.manage.own',
      'customers.read',
    ],
  },
  {
    systemKey: 'reception',
    name: 'Recepción',
    permissions: [
      'bookings.read.any',
      'bookings.manage.any',
      'customers.read',
      'customers.manage',
    ],
  },
];

export const OWNER_SYSTEM_KEY = 'owner';
