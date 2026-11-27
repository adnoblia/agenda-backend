import { Module } from '@nestjs/common';
import { TenancyModule } from '../tenancy/tenancy.module.js';
import { OutboxModule } from '../outbox/outbox.module.js';
import { BookingsService } from './bookings.service.js';
import { PublicBookingsController } from './public-bookings.controller.js';
import { StaffBookingsController } from './staff-bookings.controller.js';

@Module({
  imports: [TenancyModule, OutboxModule],
  controllers: [StaffBookingsController, PublicBookingsController],
  providers: [BookingsService],
  exports: [BookingsService],
})
export class BookingsModule {}
