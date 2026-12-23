import { Module } from '@nestjs/common';
import { AuthenticationModule } from '@nestjs/authentication';
import { AuthorizationModule } from '@nestjs/authorization';
import { ConfigModule } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { createObserveModule } from '@nestjs/observe';
import { env } from './config/env.js';
import { AuditModule } from './audit/audit.module.js';
import { AvailabilityModule } from './availability/availability.module.js';
import { BookingsModule } from './bookings/bookings.module.js';
import { WorkersModule } from './notifications/workers.module.js';
import { PanelModule } from './panel/panel.module.js';
import { ThrottlingModule } from './throttling/throttling.module.js';
import { LocationsModule } from './locations/locations.module.js';
import { CustomersModule } from './customers/customers.module.js';
import { ResourcesModule } from './resources/resources.module.js';
import { SchedulesModule } from './schedules/schedules.module.js';
import { ServicesModule } from './services/services.module.js';
import { DatabaseModule } from './database/database.module.js';
import { buildDataSourceOptions } from './database/database.options.js';
import { HealthModule } from './health/health.module.js';
import { IdentityModule } from './identity/identity.module.js';
import { RolesModule } from './roles/roles.module.js';
import { StaffModule } from './staff/staff.module.js';
import { TenancyModule } from './tenancy/tenancy.module.js';
import { TenantsModule } from './tenants/tenants.module.js';
import { PlatformAdminModule } from './platform-admin/platform-admin.module.js';

export const { ObserveModule, ObserveInstrument } = createObserveModule();

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, load: [() => env] }),
    // Trazas distribuidas, registros correlacionados, métricas de solicitudes y tareas, telemetría
    // de errores, alarmas y más, sin configuración extra. Regístrate en https://observe.nestjs.com
    // y luego ejecuta `npx @nestjs/observe link` para escribir tu par de claves en .env.
    ObserveModule.forRoot({
      // Telemetría solo en producción: las ejecuciones locales y las pruebas no envían nada.
      enabled: env.NODE_ENV === 'production',
      appKey: process.env.OBSERVE_APP_KEY ?? 'YOUR_APP_KEY',
      appSecret: process.env.OBSERVE_APP_SECRET ?? 'YOUR_APP_SECRET',
      serviceId: 'agenda-backend',
      http: { ignore: ['/health', '/ready'] },
    }),
    TypeOrmModule.forRoot(
      {
        ...buildDataSourceOptions(env.DATABASE_URL, env.DATABASE_SSL),
        autoLoadEntities: true,
      },
    ),
    // El orden importa: el guard global de autenticación debe ejecutarse antes
    // que el de autorización, o la aplicación se niega a arrancar.
    AuthenticationModule.forRoot({
      accessToken: { key: env.JWT_SECRET, ttl: '15m' },
      refreshToken: { ttl: '14d', absoluteTtl: '90d' },
    }),
    AuthorizationModule.forRoot(),
    DatabaseModule,
    AuditModule,
    TenancyModule,
    IdentityModule,
    TenantsModule,
    PlatformAdminModule,
    RolesModule,
    StaffModule,
    ResourcesModule,
    ServicesModule,
    SchedulesModule,
    CustomersModule,
    AvailabilityModule,
    BookingsModule,
    PanelModule,
    LocationsModule,
    ThrottlingModule,
    HealthModule,
    ...(env.WORKERS_ENABLED ? [WorkersModule] : []),
  ],
})
export class AppModule {}
