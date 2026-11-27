import { Body, Controller, Get, Param, Patch, Post } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { RequireMembership, RequirePermission } from '../tenancy/require-permission.decorator.js';
import { User } from '../identity/user.entity.js';
import { ServicesService, type ServiceView } from './services.service.js';
import {
  createServiceSchema,
  updateServiceSchema,
  type CreateService,
  type UpdateService,
} from './services.schemas.js';

@ApiTags('services')
@ApiBearerAuth()
@Controller('tenants/:tenantId/services')
export class ServicesController {
  constructor(private readonly services: ServicesService) {}

  @Get()
  @RequireMembership()
  list(@Param('tenantId') tenantId: string): Promise<ServiceView[]> {
    return this.services.list(tenantId);
  }

  @Post()
  @RequirePermission('services.manage')
  create(
    @CurrentUser() user: User,
    @Param('tenantId') tenantId: string,
    @Body({ schema: createServiceSchema }) body: CreateService,
  ): Promise<ServiceView> {
    return this.services.create(tenantId, user.id, body);
  }

  @Patch(':serviceId')
  @RequirePermission('services.manage')
  update(
    @CurrentUser() user: User,
    @Param('tenantId') tenantId: string,
    @Param('serviceId') serviceId: string,
    @Body({ schema: updateServiceSchema }) body: UpdateService,
  ): Promise<ServiceView> {
    return this.services.update(tenantId, user.id, serviceId, body);
  }
}
