/**
 * Los permisos que un inquilino puede combinar en roles. El catálogo está fijo en
 * el código; lo que cada negocio hace con él (qué roles existen, quién los tiene)
 * se configura en tiempo de ejecución.
 *
 * "own" significa: solo el recurso vinculado a la propia membresía de quien llama
 * (su agenda, sus reservas). "any" significa todos los recursos del inquilino.
 */
export const PERMISSIONS = [
  'tenant.settings.manage',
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
  'bookings.confirm.own',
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
 * Lo único que un propietario puede dar a un puesto (rol creado por él). Todo lo demás
 * (gestionar personas, horarios, servicios, cobros) es exclusivo del propietario.
 * `bookings.read.own` es la base: ver la propia agenda. `bookings.confirm.own` permite
 * confirmar solo las reservas de esa agenda.
 */
export const ROLE_ASSIGNABLE_PERMISSIONS: readonly Permission[] = [
  'bookings.read.own',
  'bookings.confirm.own',
];

/**
 * Roles precargados en cada inquilino nuevo. El propietario conserva todos los permisos y
 * no se puede editar, así un negocio nunca puede quedarse sin acceso. "Empleado" es el
 * puesto por defecto de quien no tiene permisos extra: solo ve su agenda.
 */
export const SEEDED_ROLES: readonly SystemRoleDefinition[] = [
  { systemKey: 'owner', name: 'Owner', permissions: PERMISSIONS },
  {
    systemKey: 'employee',
    name: 'Empleado',
    permissions: ['bookings.read.own'],
  },
];

export const OWNER_SYSTEM_KEY = 'owner';
export const EMPLOYEE_SYSTEM_KEY = 'employee';
