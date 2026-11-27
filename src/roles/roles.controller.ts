import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Patch, Post } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { User } from '../identity/user.entity.js';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { RequirePermission } from '../tenancy/require-permission.decorator.js';
import { RolesService, type RoleView } from './roles.service.js';
import { createRoleSchema, updateRoleSchema, type CreateRole, type UpdateRole } from './roles.schemas.js';

@ApiTags('roles')
@ApiBearerAuth()
@RequirePermission('roles.manage')
@Controller('tenants/:tenantId/roles')
export class RolesController {
  constructor(private readonly roles: RolesService) {}

  @Get()
  list(@Param('tenantId') tenantId: string): Promise<RoleView[]> {
    return this.roles.list(tenantId);
  }

  @Post()
  create(
    @CurrentUser() user: User,
    @Param('tenantId') tenantId: string,
    @Body({ schema: createRoleSchema }) body: CreateRole,
  ): Promise<RoleView> {
    return this.roles.create(tenantId, user.id, body);
  }

  @Patch(':roleId')
  update(
    @CurrentUser() user: User,
    @Param('tenantId') tenantId: string,
    @Param('roleId') roleId: string,
    @Body({ schema: updateRoleSchema }) body: UpdateRole,
  ): Promise<RoleView> {
    return this.roles.update(tenantId, user.id, roleId, body);
  }

  @Delete(':roleId')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(
    @CurrentUser() user: User,
    @Param('tenantId') tenantId: string,
    @Param('roleId') roleId: string,
  ): Promise<void> {
    return this.roles.remove(tenantId, user.id, roleId);
  }
}
