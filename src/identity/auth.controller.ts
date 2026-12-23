import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
} from '@nestjs/common';
import { Public } from '@nestjs/authentication';
import { Throttle } from '@nestjs/throttler';
import { env } from '../config/env.js';
import { ApiTags } from '@nestjs/swagger';
import { AuthService, type SessionResult } from './auth.service.js';
import { refreshSchema, signInSchema, signUpSchema, type Refresh, type SignIn, type SignUp } from './auth.schemas.js';
import type { TokenPair } from '@nestjs/authentication';

/** Las claves y los tokens son la superficie de ataque: un límite mucho más estricto que en el resto de la API. */
@ApiTags('auth')
@Public()
@Throttle({ default: { limit: env.AUTH_RATE_LIMIT_PER_MINUTE, ttl: 60_000 } })
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Post('sign-up')
  signUp(@Body({ schema: signUpSchema }) body: SignUp): Promise<SessionResult> {
    return this.auth.signUp(body);
  }

  @Post('sign-in')
  @HttpCode(HttpStatus.OK)
  signIn(@Body({ schema: signInSchema }) body: SignIn): Promise<SessionResult> {
    return this.auth.signIn(body);
  }

  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  refresh(@Body({ schema: refreshSchema }) body: Refresh): Promise<TokenPair> {
    return this.auth.refresh(body.refreshToken);
  }

  @Post('sign-out')
  @HttpCode(HttpStatus.NO_CONTENT)
  async signOut(@Body({ schema: refreshSchema }) body: Refresh): Promise<void> {
    await this.auth.signOut(body.refreshToken);
  }
}
