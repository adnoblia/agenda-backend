import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Post, Query } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { RequireMembership } from '../tenancy/require-permission.decorator.js';
import { User } from '../identity/user.entity.js';
import { SchedulesService, type ExceptionView } from './schedules.service.js';
import { createExceptionSchema, listExceptionsQuerySchema, type CreateException, type ListExceptionsQuery } from './schedules.schemas.js';

@ApiTags('schedules')
@ApiBearerAuth()
@RequireMembership()
@Controller('tenants/:tenantId/schedule-exceptions')
export class ScheduleExceptionsController {
  constructor(private readonly schedules: SchedulesService) {}

  @Get()
  list(
    @Param('tenantId') tenantId: string,
    @Query({ schema: listExceptionsQuerySchema }) query: ListExceptionsQuery,
  ): Promise<ExceptionView[]> {
    return this.schedules.listExceptions(tenantId, query.resourceId);
  }

  @Post()
  create(
    @CurrentUser() user: User,
    @Param('tenantId') tenantId: string,
    @Body({ schema: createExceptionSchema }) body: CreateException,
  ): Promise<ExceptionView> {
    return this.schedules.createException(user, tenantId, body);
  }

  @Delete(':exceptionId')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(
    @CurrentUser() user: User,
    @Param('tenantId') tenantId: string,
    @Param('exceptionId') exceptionId: string,
  ): Promise<void> {
    return this.schedules.deleteException(user, tenantId, exceptionId);
  }
}
