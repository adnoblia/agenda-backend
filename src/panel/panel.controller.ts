import { Controller, ForbiddenException, Get, Param, Query } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { RequireMembership, RequirePermission } from '../tenancy/require-permission.decorator.js';
import { TenantPolicy } from '../tenancy/tenant.policy.js';
import { User } from '../identity/user.entity.js';
import { PanelService, type CalendarView, type PanelMetrics } from './panel.service.js';
import { panelRangeSchema, type PanelRange } from './panel.schemas.js';

@ApiTags('panel')
@ApiBearerAuth()
@RequireMembership()
@Controller('tenants/:tenantId')
export class PanelController {
  constructor(
    private readonly panel: PanelService,
    private readonly policy: TenantPolicy,
  ) {}

  /** Vista de agenda: los recursos y las reservas que quien llama puede ver en la ventana. */
  @Get('calendar')
  async calendar(
    @CurrentUser() user: User,
    @Param('tenantId') tenantId: string,
    @Query({ schema: panelRangeSchema }) range: PanelRange,
  ): Promise<CalendarView> {
    const scope = await this.policy.bookingReadScope(user, tenantId);
    if (!scope) throw new ForbiddenException('You need bookings.read.any or bookings.read.own');
    return this.panel.calendar(tenantId, scope, range);
  }

  /** Ocupación, cancelaciones e inasistencias en la ventana. Requiere reports.read. */
  @Get('metrics')
  @RequirePermission('reports.read')
  metrics(
    @Param('tenantId') tenantId: string,
    @Query({ schema: panelRangeSchema }) range: PanelRange,
  ): Promise<PanelMetrics> {
    return this.panel.metrics(tenantId, range);
  }
}
