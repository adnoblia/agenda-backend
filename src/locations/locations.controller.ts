import { Body, Controller, Get, Param, Patch, Post } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { RequireMembership, RequirePermission } from '../tenancy/require-permission.decorator.js';
import { User } from '../identity/user.entity.js';
import { LocationsService, type LocationView } from './locations.service.js';
import { createLocationSchema, updateLocationSchema, type CreateLocation, type UpdateLocation } from './locations.schemas.js';

@ApiTags('locations')
@ApiBearerAuth()
@Controller('tenants/:tenantId/locations')
export class LocationsController {
  constructor(private readonly locations: LocationsService) {}

  @Get()
  @RequireMembership()
  list(@Param('tenantId') tenantId: string): Promise<LocationView[]> {
    return this.locations.list(tenantId);
  }

  @Post()
  @RequirePermission('resources.manage')
  create(
    @CurrentUser() user: User,
    @Param('tenantId') tenantId: string,
    @Body({ schema: createLocationSchema }) body: CreateLocation,
  ): Promise<LocationView> {
    return this.locations.create(tenantId, user.id, body);
  }

  @Patch(':locationId')
  @RequirePermission('resources.manage')
  update(
    @CurrentUser() user: User,
    @Param('tenantId') tenantId: string,
    @Param('locationId') locationId: string,
    @Body({ schema: updateLocationSchema }) body: UpdateLocation,
  ): Promise<LocationView> {
    return this.locations.update(tenantId, user.id, locationId, body);
  }
}
