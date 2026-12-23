import { Global, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { User } from '../identity/user.entity.js';
import { Membership } from '../staff/membership.entity.js';
import { Role } from '../roles/role.entity.js';
import { RoleService } from '../roles/role-service.entity.js';
import { Tenant } from '../tenants/tenant.entity.js';
import { TenantSettings } from '../tenants/tenant-settings.entity.js';
import { Resource } from '../resources/resource.entity.js';
import { ResourceService } from '../resources/resource-service.entity.js';
import { BookableService } from '../services/bookable-service.entity.js';
import { WorkingHours } from '../schedules/working-hours.entity.js';
import { ScheduleException } from '../schedules/schedule-exception.entity.js';
import { Customer } from '../customers/customer.entity.js';
import { AuditEntry } from '../audit/audit-entry.entity.js';
import { Booking } from '../bookings/booking.entity.js';
import { BookingEvent } from '../bookings/booking-event.entity.js';
import { Location } from '../locations/location.entity.js';
import { DatabaseContext } from './database-context.js';

/**
 * Registra cada entidad en el origen de datos (autoLoadEntities solo carga
 * lo que nombra `forFeature()`) y provee el ayudante de consultas con alcance.
 */
@Global()
@Module({
  imports: [
    TypeOrmModule.forFeature([
      User,
      Tenant,
      TenantSettings,
      Role,
      RoleService,
      Membership,
      Resource,
      ResourceService,
      BookableService,
      WorkingHours,
      ScheduleException,
      Customer,
      AuditEntry,
      Booking,
      BookingEvent,
      Location,
    ]),
  ],
  providers: [DatabaseContext],
  exports: [DatabaseContext, TypeOrmModule],
})
export class DatabaseModule {}
