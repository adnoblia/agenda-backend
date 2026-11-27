import { Module } from '@nestjs/common';
import { StaffModule } from '../staff/staff.module.js';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { JwtAuthProvider } from './jwt-auth.provider.js';
import { MeController } from './me.controller.js';
import { RefreshTokenPgStore } from './refresh-token.store.js';

@Module({
  imports: [StaffModule],
  controllers: [AuthController, MeController],
  providers: [AuthService, JwtAuthProvider, RefreshTokenPgStore],
})
export class IdentityModule {}
