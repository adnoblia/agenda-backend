import type { RESPONSE_SCHEMAS } from './schemas.js';

type SchemaName = keyof typeof RESPONSE_SCHEMAS;

/** Lo que devuelve una operación cuando tiene éxito. `list` envuelve la forma en un arreglo. */
export interface Success {
  status: number;
  schema?: SchemaName;
  list?: boolean;
  description: string;
}

export interface OperationDoc {
  summary: string;
  success: Success;
}

const created = (schema: SchemaName, description: string): Success => ({ status: 201, schema, description });
const ok = (schema: SchemaName, description: string): Success => ({ status: 200, schema, description });
const list = (schema: SchemaName, description: string): Success => ({ status: 200, schema, list: true, description });
const noContent = (description: string): Success => ({ status: 204, description });

/**
 * Una entrada por operación, con el operationId que genera Swagger como clave
 * (`<Controller>_<method>`). Los resúmenes y las respuestas viven aquí, no en los
 * controladores, para que la superficie de la API se pueda leer en un solo lugar.
 */
export const OPERATIONS: Record<string, OperationDoc> = {
  AuthController_signUp: { summary: 'Crear cuenta', success: created('Session', 'Cuenta creada y sesión iniciada.') },
  AuthController_signIn: { summary: 'Iniciar sesión', success: ok('Session', 'Sesión iniciada.') },
  AuthController_refresh: {
    summary: 'Renovar tokens',
    success: ok('TokenPair', 'Par nuevo. El refresh token anterior queda gastado.'),
  },
  AuthController_signOut: { summary: 'Cerrar esta sesión', success: noContent('Sesión cerrada.') },

  MeController_me: { summary: 'Mi cuenta y mis empresas', success: ok('Me', 'Usuario y membresías.') },
  MeController_accept: {
    summary: 'Aceptar una invitación',
    success: ok('MyMembership', 'La membresía pasa a activa.'),
  },

  TenantsController_create: {
    summary: 'Crear empresa',
    success: created('Tenant', 'Empresa creada. Quien la crea queda como dueño.'),
  },
  TenantsController_get: { summary: 'Datos de la empresa', success: ok('Tenant', 'Datos de la empresa.') },
  TenantsController_update: { summary: 'Editar nombre o zona horaria', success: ok('Tenant', 'Empresa actualizada.') },
  TenantsController_getSettings: { summary: 'Políticas de reserva', success: ok('Settings', 'Políticas actuales.') },
  TenantsController_updateSettings: {
    summary: 'Cambiar políticas de reserva',
    success: ok('Settings', 'Políticas actualizadas.'),
  },
  PlatformAdminController_tenants: {
    summary: 'Negocios de la plataforma (admin)',
    success: list('AdminTenant', 'Todos los negocios con su estado.'),
  },
  PlatformAdminController_tenant: {
    summary: 'Un negocio con sus sedes y su personal (admin)',
    success: ok('AdminTenantDetail', 'Detalle del negocio.'),
  },
  PlatformAdminController_suspend: {
    summary: 'Suspender un negocio (admin)',
    success: ok('Tenant', 'Negocio suspendido: su personal y su página pública dejan de responder.'),
  },
  PlatformAdminController_reactivate: {
    summary: 'Reactivar un negocio (admin)',
    success: ok('Tenant', 'Negocio activo de nuevo.'),
  },
  PlatformAdminController_remove: {
    summary: 'Eliminar un negocio (admin)',
    success: ok('Tenant', 'Negocio dado de baja. Los datos se conservan; la URL queda reservada.'),
  },
  PlatformAdminController_suspendLocation: {
    summary: 'Suspender una sede (admin)',
    success: { status: 200, description: 'Sede suspendida: su personal y sus recursos dejan de atender.' },
  },
  PlatformAdminController_reactivateLocation: {
    summary: 'Reactivar una sede (admin)',
    success: { status: 200, description: 'Sede activa de nuevo.' },
  },
  PlatformAdminController_users: { summary: 'Cuentas de usuario (admin)', success: list('AdminUser', 'Usuarios.') },
  PlatformAdminController_disable: {
    summary: 'Deshabilitar una cuenta (admin)',
    success: { status: 200, description: 'La cuenta ya no puede entrar ni usar la app.' },
  },
  PlatformAdminController_enable: {
    summary: 'Habilitar una cuenta (admin)',
    success: { status: 200, description: 'La cuenta puede volver a entrar.' },
  },

  StaffController_list: { summary: 'Personal de la empresa', success: list('Member', 'Personal.') },
  StaffController_invite: {
    summary: 'Invitar a una cuenta existente',
    success: created('Member', 'Invitación creada (pendiente de aceptar).'),
  },
  StaffController_update: { summary: 'Cambiar rol, cargo o estado', success: ok('Member', 'Membresía actualizada.') },

  RolesController_list: { summary: 'Roles de la empresa', success: list('Role', 'Roles.') },
  RolesController_create: { summary: 'Crear rol', success: created('Role', 'Rol creado.') },
  RolesController_update: { summary: 'Editar rol', success: ok('Role', 'Rol actualizado.') },
  RolesController_remove: { summary: 'Borrar rol propio', success: noContent('Rol borrado.') },

  ResourcesController_list: { summary: 'Recursos con sus servicios', success: list('Resource', 'Recursos.') },
  ResourcesController_create: { summary: 'Crear recurso', success: created('Resource', 'Recurso creado.') },
  ResourcesController_update: { summary: 'Editar recurso', success: ok('Resource', 'Recurso actualizado.') },
  ResourcesController_setServices: {
    summary: 'Reemplazar los servicios del recurso',
    success: ok('Resource', 'Recurso con sus servicios nuevos.'),
  },

  ServicesController_list: { summary: 'Catálogo de servicios', success: list('Service', 'Servicios.') },
  ServicesController_create: { summary: 'Crear servicio', success: created('Service', 'Servicio creado.') },
  ServicesController_update: { summary: 'Editar servicio', success: ok('Service', 'Servicio actualizado.') },

  WorkingHoursController_get: {
    summary: 'Horario semanal del recurso',
    success: list('WorkingBlock', 'Bloques de horario, en hora local del recurso.'),
  },
  WorkingHoursController_replace: {
    summary: 'Reemplazar el horario semanal',
    success: list('WorkingBlock', 'Horario guardado.'),
  },

  ScheduleExceptionsController_list: {
    summary: 'Excepciones de un recurso',
    success: list('Exception', 'Excepciones del recurso y las de toda la empresa.'),
  },
  ScheduleExceptionsController_create: {
    summary: 'Crear excepción',
    success: created('Exception', 'Excepción creada.'),
  },
  ScheduleExceptionsController_remove: { summary: 'Borrar excepción', success: noContent('Excepción borrada.') },

  CustomersController_list: { summary: 'Buscar clientes', success: list('Customer', 'Hasta 100 clientes.') },
  CustomersController_create: { summary: 'Crear cliente', success: created('Customer', 'Cliente creado.') },
  CustomersController_update: { summary: 'Editar cliente', success: ok('Customer', 'Cliente actualizado.') },

  LocationsController_list: { summary: 'Sedes de la empresa', success: list('Location', 'Sedes.') },
  LocationsController_create: { summary: 'Crear sede', success: created('Location', 'Sede creada.') },
  LocationsController_update: { summary: 'Editar sede', success: ok('Location', 'Sede actualizada.') },

  PublicAvailabilityController_search: {
    summary: 'Huecos reservables (público)',
    success: ok('Availability', 'Huecos libres según horario, excepciones, reservas y márgenes.'),
  },
  PublicAvailabilityController_locations: {
    summary: 'Sedes activas (público)',
    success: list('PublicLocation', 'Sedes activas.'),
  },
  PublicAvailabilityController_catalog: {
    summary: 'Servicios y recursos reservables (público)',
    success: ok('PublicCatalog', 'Servicios activos y recursos que aceptan reservas, con sus servicios.'),
  },

  PublicBookingsController_hold: {
    summary: 'Reservar un hueco (crea un hold)',
    success: created('CreatedBooking', 'Hold creado. Guarda manageToken: es el único acceso a la reserva.'),
  },
  PublicBookingsController_get: {
    summary: 'Ver mi reserva',
    success: ok('Booking', 'Reserva (requiere X-Booking-Token).'),
  },
  PublicBookingsController_confirm: {
    summary: 'Confirmar mi reserva',
    success: ok('Booking', 'Reserva confirmada o pendiente, según la empresa.'),
  },
  PublicBookingsController_cancel: {
    summary: 'Cancelar mi reserva',
    success: ok('Booking', 'Reserva cancelada (dentro del plazo gratuito).'),
  },
  PublicBookingsController_reschedule: {
    summary: 'Cambiar la hora de mi reserva',
    success: ok('CreatedBooking', 'Reserva nueva y token nuevo. La anterior queda cancelada.'),
  },

  StaffBookingsController_list: {
    summary: 'Reservas en una ventana',
    success: list('Booking', 'Reservas de la ventana, según tu alcance (todas o las de tu agenda).'),
  },
  StaffBookingsController_create: {
    summary: 'Crear reserva de mostrador',
    success: created('Booking', 'Reserva creada (confirmada por defecto).'),
  },
  StaffBookingsController_get: { summary: 'Detalle de una reserva', success: ok('Booking', 'Reserva.') },
  StaffBookingsController_reschedule: {
    summary: 'Reprogramar',
    success: ok('Booking', 'Reserva nueva; la anterior queda cancelada.'),
  },
  StaffBookingsController_confirm: { summary: 'Confirmar', success: ok('Booking', 'Reserva confirmada.') },
  StaffBookingsController_cancel: { summary: 'Cancelar', success: ok('Booking', 'Reserva cancelada.') },
  StaffBookingsController_complete: {
    summary: 'Marcar como completada',
    success: ok('Booking', 'Completada (solo tras la hora de inicio).'),
  },
  StaffBookingsController_noShow: {
    summary: 'Marcar no-show',
    success: ok('Booking', 'No-show (solo tras la hora de inicio).'),
  },

  PanelController_calendar: {
    summary: 'Agenda por recurso',
    success: ok('Calendar', 'Recursos visibles y sus reservas en la ventana.'),
  },
  PanelController_metrics: {
    summary: 'Ocupación, cancelaciones y no-shows',
    success: ok('Metrics', 'Métricas de la ventana, con desglose por recurso.'),
  },

  HealthController_live: { summary: 'Liveness', success: { status: 200, description: 'El proceso responde.' } },
  HealthController_ready: { summary: 'Readiness', success: { status: 200, description: 'Responde y la base de datos está accesible.' } },
};
