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

export const { ObserveModule, ObserveInstrument } = createObserveModule();

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, load: [() => env] }),
    // Distributed tracing, auto-correlated logs, request/job metrics, error
    // telemetry, alarms, and more — out of the box. Sign up at https://observe.nestjs.com,
    // then run `npx @nestjs/observe link` to write your key pair into .env.
    ObserveModule.forRoot({
      // Telemetry only in production: local runs and tests send nothing.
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
    // Order matters: authentication's global guard must run before
    // authorization's, or the app refuses to start.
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
