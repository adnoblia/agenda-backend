import { Module } from '@nestjs/common';
import { ScheduleExceptionsController } from './schedule-exceptions.controller.js';
import { SchedulesService } from './schedules.service.js';
import { WorkingHoursController } from './working-hours.controller.js';

@Module({
  controllers: [WorkingHoursController, ScheduleExceptionsController],
  providers: [SchedulesService],
})
export class SchedulesModule {}
