import { Injectable } from '@nestjs/common';
import {
  PasswordHasher,
  RefreshTokenError,
  TokenService,
  type TokenPair,
} from '@nestjs/authentication';
import { DatabaseContext } from '../database/database-context.js';
import { isPgError, PG_UNIQUE_VIOLATION } from '../database/pg-errors.js';
import { DomainError } from '../common/errors/domain.error.js';
import { randomUUID } from 'node:crypto';
import { User } from './user.entity.js';
import type { SignIn, SignUp } from './auth.schemas.js';

export interface SessionResult extends TokenPair {
  user: PublicUser;
}

export interface PublicUser {
  id: string;
  email: string;
  name: string;
}

export function toPublicUser(user: User): PublicUser {
  return { id: user.id, email: user.email, name: user.name };
}

@Injectable()
export class AuthService {
  constructor(
    private readonly db: DatabaseContext,
    private readonly passwords: PasswordHasher,
    private readonly tokens: TokenService,
  ) {}

  async signUp(input: SignUp): Promise<SessionResult> {
    const passwordHash = await this.passwords.hash(input.password);
    const user = new User();
    Object.assign(user, {
      id: randomUUID(),
      email: input.email,
      passwordHash,
      name: input.name,
      phone: null,
    });

    try {
      await this.db.global((manager) => manager.insert(User, user));
    } catch (error) {
      if (isPgError(error, PG_UNIQUE_VIOLATION)) {
        throw new DomainError('EMAIL_TAKEN', 'An account with this email already exists', 409);
      }
      throw error;
    }

    return this.session(user);
  }

  /**
   * La misma respuesta para un correo desconocido y una clave incorrecta, tras el mismo
   * trabajo de hash: la respuesta nunca revela qué correos existen.
   */
  async signIn(input: SignIn): Promise<SessionResult> {
    const user = await this.db.global((manager) =>
      manager
        .createQueryBuilder(User, 'user')
        .addSelect('user.passwordHash')
        .where('user.email = :email', { email: input.email })
        .getOne(),
    );

    const valid = await this.passwords.verify(input.password, user?.passwordHash);
    if (!user || !valid) {
      throw new DomainError('INVALID_CREDENTIALS', 'Invalid email or password', 401);
    }
    if (user.disabledAt) {
      throw new DomainError('ACCOUNT_DISABLED', 'This account is disabled. Contact the business or support.', 403);
    }
    return this.session(user);
  }

  async refresh(refreshToken: string): Promise<TokenPair> {
    try {
      return await this.tokens.refresh(refreshToken);
    } catch (error) {
      if (error instanceof RefreshTokenError) {
        throw new DomainError('REFRESH_TOKEN_INVALID', 'Refresh token is invalid, expired or reused', 401);
      }
      throw error;
    }
  }

  /** Cierra la sesión en este dispositivo. Los tokens desconocidos no son un error (RFC 7009). */
  async signOut(refreshToken: string): Promise<void> {
    await this.tokens.revoke(refreshToken);
  }

  private async session(user: User): Promise<SessionResult> {
    const pair = await this.tokens.issue(user.id, { method: 'password' });
    return { ...pair, user: toPublicUser(user) };
  }
}
