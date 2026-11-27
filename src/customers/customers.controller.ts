import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { RequirePermission } from '../tenancy/require-permission.decorator.js';
import { User } from '../identity/user.entity.js';
import { CustomersService, type CustomerView } from './customers.service.js';
import {
  createCustomerSchema,
  listCustomersQuerySchema,
  updateCustomerSchema,
  type CreateCustomer,
  type ListCustomersQuery,
  type UpdateCustomer,
} from './customers.schemas.js';

@ApiTags('customers')
@ApiBearerAuth()
@Controller('tenants/:tenantId/customers')
export class CustomersController {
  constructor(private readonly customers: CustomersService) {}

  @Get()
  @RequirePermission('customers.read')
  list(
    @Param('tenantId') tenantId: string,
    @Query({ schema: listCustomersQuerySchema }) query: ListCustomersQuery,
  ): Promise<CustomerView[]> {
    return this.customers.list(tenantId, query.q);
  }

  @Post()
  @RequirePermission('customers.manage')
  create(
    @CurrentUser() user: User,
    @Param('tenantId') tenantId: string,
    @Body({ schema: createCustomerSchema }) body: CreateCustomer,
  ): Promise<CustomerView> {
    return this.customers.create(tenantId, user.id, body);
  }

  @Patch(':customerId')
  @RequirePermission('customers.manage')
  update(
    @CurrentUser() user: User,
    @Param('tenantId') tenantId: string,
    @Param('customerId') customerId: string,
    @Body({ schema: updateCustomerSchema }) body: UpdateCustomer,
  ): Promise<CustomerView> {
    return this.customers.update(tenantId, user.id, customerId, body);
  }
}
