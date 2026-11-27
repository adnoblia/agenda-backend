import { Module } from '@nestjs/common';
import { AvailabilityService } from './availability.service.js';
import { PublicAvailabilityController } from './public-availability.controller.js';

@Module({
  controllers: [PublicAvailabilityController],
  providers: [AvailabilityService],
})
export class AvailabilityModule {}
