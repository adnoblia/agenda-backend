import { Module } from '@nestjs/common';
import { BookingsModule } from '../bookings/bookings.module.js';
import { TenancyModule } from '../tenancy/tenancy.module.js';
import { PanelController } from './panel.controller.js';
import { PanelService } from './panel.service.js';

@Module({
  imports: [BookingsModule, TenancyModule],
  controllers: [PanelController],
  providers: [PanelService],
})
export class PanelModule {}
