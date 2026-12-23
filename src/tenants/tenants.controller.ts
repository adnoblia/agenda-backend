import { Body, Controller, Get, Param, Patch, Post } from '@nestjs/common';
import { Can } from '@nestjs/authorization';
import { CurrentUser } from '@nestjs/authentication';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { RequireMembership, RequirePermission } from '../tenancy/require-permission.decorator.js';
import { User } from '../identity/user.entity.js';
import { TenantsService, type SettingsView, type TenantView } from './tenants.service.js';
import {
  createTenantSchema,
  updateSettingsSchema,
  updateTenantSchema,
  type CreateTenant,
  type UpdateSettings,
  type UpdateTenant,
} from './tenants.schemas.js';

@ApiTags('tenants')
@ApiBearerAuth()
@Controller('tenants')
export class TenantsController {
  constructor(private readonly tenants: TenantsService) {}

  /** Cualquier usuario con sesión iniciada puede abrir un negocio; pasa a ser su propietario. */
  @Post()
  @Can.Anyone()
  create(
    @CurrentUser() user: User,
    @Body({ schema: createTenantSchema }) body: CreateTenant,
  ): Promise<TenantView> {
    return this.tenants.create(user, body);
  }

  @Get(':tenantId')
  @RequireMembership()
  get(@Param('tenantId') tenantId: string): Promise<TenantView> {
    return this.tenants.get(tenantId);
  }

  @Patch(':tenantId')
  @RequirePermission('tenant.settings.manage')
  update(
    @CurrentUser() user: User,
    @Param('tenantId') tenantId: string,
    @Body({ schema: updateTenantSchema }) body: UpdateTenant,
  ): Promise<TenantView> {
    return this.tenants.update(tenantId, user.id, body);
  }

  @Get(':tenantId/settings')
  @RequirePermission('tenant.settings.manage')
  getSettings(@Param('tenantId') tenantId: string): Promise<SettingsView> {
    return this.tenants.getSettings(tenantId);
  }

  @Patch(':tenantId/settings')
  @RequirePermission('tenant.settings.manage')
  updateSettings(
    @CurrentUser() user: User,
    @Param('tenantId') tenantId: string,
    @Body({ schema: updateSettingsSchema }) body: UpdateSettings,
  ): Promise<SettingsView> {
    return this.tenants.updateSettings(tenantId, user.id, body);
  }
}
