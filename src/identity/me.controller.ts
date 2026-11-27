import { Controller, Get, HttpCode, HttpStatus, Param, Post } from '@nestjs/common';
import { Can } from '@nestjs/authorization';
import { CurrentUser } from '@nestjs/authentication';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { StaffService, type MyMembershipView } from '../staff/staff.service.js';
import { User } from './user.entity.js';
import { toPublicUser, type PublicUser } from './auth.service.js';

@ApiTags('me')
@ApiBearerAuth()
@Can.Anyone()
@Controller('me')
export class MeController {
  constructor(private readonly staff: StaffService) {}

  @Get()
  async me(
    @CurrentUser() user: User,
  ): Promise<{ user: PublicUser; memberships: MyMembershipView[] }> {
    return {
      user: toPublicUser(user),
      memberships: await this.staff.myMemberships(user.id),
    };
  }

  @Post('memberships/:membershipId/accept')
  @HttpCode(HttpStatus.OK)
  accept(
    @CurrentUser() user: User,
    @Param('membershipId') membershipId: string,
  ): Promise<MyMembershipView> {
    return this.staff.accept(user.id, membershipId);
  }
}
