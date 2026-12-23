import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, UseGuards } from '@nestjs/common';
import { Can } from '@nestjs/authorization';
import { CurrentUser } from '@nestjs/authentication';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { User } from '../identity/user.entity.js';
import { deleteTenantSchema, suspendTenantSchema, type DeleteTenant, type SuspendTenant } from '../tenants/tenants.schemas.js';
import { PlatformAdminGuard } from './platform-admin.guard.js';
import { PlatformAdminService } from './platform-admin.service.js';

/** Área de administración de la plataforma: negocios, sedes y cuentas. Solo para su administrador. */
@ApiTags('admin')
@ApiBearerAuth()
@Can.Anyone()
@UseGuards(PlatformAdminGuard)
@Controller('admin')
export class PlatformAdminController {
  constructor(private readonly admin: PlatformAdminService) {}

  @Get('tenants')
  tenants() {
    return this.admin.listTenants();
  }

  @Get('tenants/:tenantId')
  tenant(@Param('tenantId') tenantId: string) {
    return this.admin.tenant(tenantId);
  }

  @Post('tenants/:tenantId/suspend')
  @HttpCode(HttpStatus.OK)
  suspend(
    @CurrentUser() user: User,
    @Param('tenantId') tenantId: string,
    @Body({ schema: suspendTenantSchema }) body: SuspendTenant,
  ) {
    return this.admin.suspendTenant(user.id, tenantId, body.reason);
  }

  @Post('tenants/:tenantId/reactivate')
  @HttpCode(HttpStatus.OK)
  reactivate(@CurrentUser() user: User, @Param('tenantId') tenantId: string) {
    return this.admin.reactivateTenant(user.id, tenantId);
  }

  /** Baja lógica: se confirma escribiendo la URL exacta del negocio. */
  @Post('tenants/:tenantId/delete')
  @HttpCode(HttpStatus.OK)
  remove(
    @CurrentUser() user: User,
    @Param('tenantId') tenantId: string,
    @Body({ schema: deleteTenantSchema }) body: DeleteTenant,
  ) {
    return this.admin.deleteTenant(user.id, tenantId, body.confirmSlug);
  }

  @Post('tenants/:tenantId/locations/:locationId/suspend')
  @HttpCode(HttpStatus.OK)
  suspendLocation(@CurrentUser() user: User, @Param('tenantId') tenantId: string, @Param('locationId') locationId: string) {
    return this.admin.setLocationSuspended(user.id, tenantId, locationId, true);
  }

  @Post('tenants/:tenantId/locations/:locationId/reactivate')
  @HttpCode(HttpStatus.OK)
  reactivateLocation(@CurrentUser() user: User, @Param('tenantId') tenantId: string, @Param('locationId') locationId: string) {
    return this.admin.setLocationSuspended(user.id, tenantId, locationId, false);
  }

  @Get('users')
  users() {
    return this.admin.listUsers();
  }

  @Post('users/:userId/disable')
  @HttpCode(HttpStatus.OK)
  disable(@CurrentUser() user: User, @Param('userId') userId: string) {
    return this.admin.setUserDisabled(user.id, userId, true);
  }

  @Post('users/:userId/enable')
  @HttpCode(HttpStatus.OK)
  enable(@CurrentUser() user: User, @Param('userId') userId: string) {
    return this.admin.setUserDisabled(user.id, userId, false);
  }
}
