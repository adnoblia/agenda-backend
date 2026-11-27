import { Module } from '@nestjs/common';
import { TenantPolicy } from './tenant.policy.js';

@Module({
  providers: [TenantPolicy],
  exports: [TenantPolicy],
})
export class TenancyModule {}
