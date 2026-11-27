import { Body, Controller, Get, Param, Patch, Post, Put } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { RequireMembership, RequirePermission } from '../tenancy/require-permission.decorator.js';
import { User } from '../identity/user.entity.js';
import { ResourcesService, type ResourceView } from './resources.service.js';
import {
  createResourceSchema,
  setResourceServicesSchema,
  updateResourceSchema,
  type CreateResource,
  type SetResourceServices,
  type UpdateResource,
} from './resources.schemas.js';

@ApiTags('resources')
@ApiBearerAuth()
@Controller('tenants/:tenantId/resources')
export class ResourcesController {
  constructor(private readonly resources: ResourcesService) {}

  @Get()
  @RequireMembership()
  list(@Param('tenantId') tenantId: string): Promise<ResourceView[]> {
    return this.resources.list(tenantId);
  }

  @Post()
  @RequirePermission('resources.manage')
  create(
    @CurrentUser() user: User,
    @Param('tenantId') tenantId: string,
    @Body({ schema: createResourceSchema }) body: CreateResource,
  ): Promise<ResourceView> {
    return this.resources.create(tenantId, user.id, body);
  }

  @Patch(':resourceId')
  @RequirePermission('resources.manage')
  update(
    @CurrentUser() user: User,
    @Param('tenantId') tenantId: string,
    @Param('resourceId') resourceId: string,
    @Body({ schema: updateResourceSchema }) body: UpdateResource,
  ): Promise<ResourceView> {
    return this.resources.update(tenantId, user.id, resourceId, body);
  }

  @Put(':resourceId/services')
  @RequirePermission('resources.manage')
  setServices(
    @CurrentUser() user: User,
    @Param('tenantId') tenantId: string,
    @Param('resourceId') resourceId: string,
    @Body({ schema: setResourceServicesSchema }) body: SetResourceServices,
  ): Promise<ResourceView> {
    return this.resources.setServices(tenantId, user.id, resourceId, body);
  }
}
