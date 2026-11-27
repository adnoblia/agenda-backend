import { Controller, Get, Param, Query } from '@nestjs/common';
import { Public } from '@nestjs/authentication';
import { ApiTags } from '@nestjs/swagger';
import { AvailabilityService } from './availability.service.js';
import { availabilityQuerySchema, type AvailabilityQuery } from './availability.schemas.js';

/** Open to anonymous visitors: the booking page of a business. */
@ApiTags('public')
@Public()
@Controller('public/:tenantSlug')
export class PublicAvailabilityController {
  constructor(private readonly availability: AvailabilityService) {}

  @Get('availability')
  search(
    @Param('tenantSlug') tenantSlug: string,
    @Query({ schema: availabilityQuerySchema }) query: AvailabilityQuery,
  ) {
    return this.availability.search(tenantSlug, query);
  }

  @Get('locations')
  locations(@Param('tenantSlug') tenantSlug: string) {
    return this.availability.locations(tenantSlug);
  }

  @Get('catalog')
  catalog(@Param('tenantSlug') tenantSlug: string) {
    return this.availability.catalog(tenantSlug);
  }
}
