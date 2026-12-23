import { Body, Controller, ForbiddenException, Get, HttpCode, HttpStatus, Param, Patch, Post, Query } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { RequireMembership } from '../tenancy/require-permission.decorator.js';
import { TenantPolicy } from '../tenancy/tenant.policy.js';
import { User } from '../identity/user.entity.js';
import { BookingsService, type BookingView } from './bookings.service.js';
import {
  cancelSchema,
  listBookingsQuerySchema,
  rescheduleSchema,
  staffBookingSchema,
  type Cancel,
  type ListBookingsQuery,
  type Reschedule,
  type StaffBooking,
} from './bookings.schemas.js';

/** Cada acción verifica `bookings.manage.*` para su recurso en el servicio; las lecturas verifican `bookings.read.*`. */
@ApiTags('bookings')
@ApiBearerAuth()
@RequireMembership()
@Controller('tenants/:tenantId/bookings')
export class StaffBookingsController {
  constructor(
    private readonly bookings: BookingsService,
    private readonly policy: TenantPolicy,
  ) {}

  @Get()
  async list(
    @CurrentUser() user: User,
    @Param('tenantId') tenantId: string,
    @Query({ schema: listBookingsQuerySchema }) query: ListBookingsQuery,
  ): Promise<BookingView[]> {
    const scope = await this.readScope(user, tenantId);
    return this.bookings.list(tenantId, scope, query);
  }

  @Post()
  create(
    @CurrentUser() user: User,
    @Param('tenantId') tenantId: string,
    @Body({ schema: staffBookingSchema }) body: StaffBooking,
  ): Promise<BookingView> {
    return this.bookings.createForStaff(user, tenantId, body);
  }

  @Get(':bookingId')
  async get(
    @CurrentUser() user: User,
    @Param('tenantId') tenantId: string,
    @Param('bookingId') bookingId: string,
  ): Promise<BookingView> {
    const scope = await this.readScope(user, tenantId);
    return this.bookings.getForStaff(tenantId, scope, bookingId);
  }

  @Post(':bookingId/confirm')
  @HttpCode(HttpStatus.OK)
  confirm(@CurrentUser() user: User, @Param('tenantId') tenantId: string, @Param('bookingId') id: string) {
    return this.bookings.confirmForStaff(user, tenantId, id);
  }

  @Post(':bookingId/cancel')
  @HttpCode(HttpStatus.OK)
  cancel(
    @CurrentUser() user: User,
    @Param('tenantId') tenantId: string,
    @Param('bookingId') id: string,
    @Body({ schema: cancelSchema }) body: Cancel,
  ) {
    return this.bookings.cancelForStaff(user, tenantId, id, body);
  }

  @Post(':bookingId/complete')
  @HttpCode(HttpStatus.OK)
  complete(@CurrentUser() user: User, @Param('tenantId') tenantId: string, @Param('bookingId') id: string) {
    return this.bookings.completeForStaff(user, tenantId, id);
  }

  @Post(':bookingId/no-show')
  @HttpCode(HttpStatus.OK)
  noShow(@CurrentUser() user: User, @Param('tenantId') tenantId: string, @Param('bookingId') id: string) {
    return this.bookings.noShowForStaff(user, tenantId, id);
  }

  @Patch(':bookingId')
  reschedule(
    @CurrentUser() user: User,
    @Param('tenantId') tenantId: string,
    @Param('bookingId') id: string,
    @Body({ schema: rescheduleSchema }) body: Reschedule,
  ) {
    return this.bookings.rescheduleForStaff(user, tenantId, id, body);
  }

  private async readScope(user: User, tenantId: string) {
    const scope = await this.policy.bookingReadScope(user, tenantId);
    if (!scope) throw new ForbiddenException('You need bookings.read.any or bookings.read.own');
    return scope;
  }
}
