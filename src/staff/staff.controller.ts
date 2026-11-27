import { Body, Controller, Get, Param, Patch, Post } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { User } from '../identity/user.entity.js';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { RequirePermission } from '../tenancy/require-permission.decorator.js';
import { StaffService, type MemberView } from './staff.service.js';
import { inviteStaffSchema, updateStaffSchema, type InviteStaff, type UpdateStaff } from './staff.schemas.js';

@ApiTags('staff')
@ApiBearerAuth()
@RequirePermission('staff.manage')
@Controller('tenants/:tenantId/staff')
export class StaffController {
  constructor(private readonly staff: StaffService) {}

  @Get()
  list(@Param('tenantId') tenantId: string): Promise<MemberView[]> {
    return this.staff.list(tenantId);
  }

  @Post()
  invite(
    @CurrentUser() user: User,
    @Param('tenantId') tenantId: string,
    @Body({ schema: inviteStaffSchema }) body: InviteStaff,
  ): Promise<MemberView> {
    return this.staff.invite(tenantId, user.id, body);
  }

  @Patch(':membershipId')
  update(
    @CurrentUser() user: User,
    @Param('tenantId') tenantId: string,
    @Param('membershipId') membershipId: string,
    @Body({ schema: updateStaffSchema }) body: UpdateStaff,
  ): Promise<MemberView> {
    return this.staff.update(tenantId, user.id, membershipId, body);
  }
}
