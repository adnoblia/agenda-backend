import { Body, Controller, Get, Param, Put } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { RequireMembership } from '../tenancy/require-permission.decorator.js';
import { User } from '../identity/user.entity.js';
import { SchedulesService, type WorkingBlockView } from './schedules.service.js';
import { replaceWorkingHoursSchema, type ReplaceWorkingHours } from './schedules.schemas.js';

/** La autorización es por recurso: el servicio verifica `schedules.manage.*` para él. */
@ApiTags('schedules')
@ApiBearerAuth()
@RequireMembership()
@Controller('tenants/:tenantId/resources/:resourceId/working-hours')
export class WorkingHoursController {
  constructor(private readonly schedules: SchedulesService) {}

  @Get()
  get(
    @Param('tenantId') tenantId: string,
    @Param('resourceId') resourceId: string,
  ): Promise<WorkingBlockView[]> {
    return this.schedules.getWorkingHours(tenantId, resourceId);
  }

  @Put()
  replace(
    @CurrentUser() user: User,
    @Param('tenantId') tenantId: string,
    @Param('resourceId') resourceId: string,
    @Body({ schema: replaceWorkingHoursSchema }) body: ReplaceWorkingHours,
  ): Promise<WorkingBlockView[]> {
    return this.schedules.replaceWorkingHours(user, tenantId, resourceId, body);
  }
}
