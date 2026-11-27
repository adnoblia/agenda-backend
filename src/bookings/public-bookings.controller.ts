import { Body, Controller, Get, Headers, HttpCode, HttpStatus, Param, Post } from '@nestjs/common';
import { Public } from '@nestjs/authentication';
import { ApiHeader, ApiTags } from '@nestjs/swagger';
import { BookingsService, type BookingView, type CreatedBooking } from './bookings.service.js';
import {
  cancelSchema,
  publicBookingSchema,
  rescheduleSchema,
  type Cancel,
  type PublicBooking,
  type Reschedule,
} from './bookings.schemas.js';

const TOKEN_HEADER = 'x-booking-token';

/**
 * Anonymous booking flow. The client keeps the manage token returned at creation
 * and sends it in `X-Booking-Token` for every later step.
 */
@ApiTags('public')
@Public()
@Controller('public/:tenantSlug/bookings')
export class PublicBookingsController {
  constructor(private readonly bookings: BookingsService) {}

  @Post()
  @ApiHeader({ name: 'Idempotency-Key', required: false, description: 'Same key, same booking: retries are safe' })
  async hold(
    @Param('tenantSlug') tenantSlug: string,
    @Body({ schema: publicBookingSchema }) body: PublicBooking,
    @Headers('idempotency-key') idempotencyKey?: string,
  ): Promise<CreatedBooking> {
    const tenantId = await this.bookings.tenantIdForSlug(tenantSlug);
    return this.bookings.holdForClient(tenantId, body, idempotencyKey?.slice(0, 128));
  }

  @Get(':bookingId')
  async get(
    @Param('tenantSlug') tenantSlug: string,
    @Param('bookingId') bookingId: string,
    @Headers(TOKEN_HEADER) token?: string,
  ): Promise<BookingView> {
    const tenantId = await this.bookings.tenantIdForSlug(tenantSlug);
    return this.bookings.getForClient(tenantId, bookingId, token);
  }

  @Post(':bookingId/confirm')
  @HttpCode(HttpStatus.OK)
  async confirm(
    @Param('tenantSlug') tenantSlug: string,
    @Param('bookingId') bookingId: string,
    @Headers(TOKEN_HEADER) token?: string,
  ): Promise<BookingView> {
    const tenantId = await this.bookings.tenantIdForSlug(tenantSlug);
    return this.bookings.confirmForClient(tenantId, bookingId, token);
  }

  @Post(':bookingId/cancel')
  @HttpCode(HttpStatus.OK)
  async cancel(
    @Param('tenantSlug') tenantSlug: string,
    @Param('bookingId') bookingId: string,
    @Body({ schema: cancelSchema }) body: Cancel,
    @Headers(TOKEN_HEADER) token?: string,
  ): Promise<BookingView> {
    const tenantId = await this.bookings.tenantIdForSlug(tenantSlug);
    return this.bookings.cancelForClient(tenantId, bookingId, token, body);
  }

  @Post(':bookingId/reschedule')
  @HttpCode(HttpStatus.OK)
  async reschedule(
    @Param('tenantSlug') tenantSlug: string,
    @Param('bookingId') bookingId: string,
    @Body({ schema: rescheduleSchema }) body: Reschedule,
    @Headers(TOKEN_HEADER) token?: string,
  ): Promise<CreatedBooking> {
    const tenantId = await this.bookings.tenantIdForSlug(tenantSlug);
    return this.bookings.rescheduleForClient(tenantId, bookingId, token, body);
  }
}
