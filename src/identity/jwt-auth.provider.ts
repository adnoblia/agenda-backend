import { Injectable } from '@nestjs/common';
import {
  AuthenticationRegistry,
  JwtBearerProvider,
  type JwtClaims,
} from '@nestjs/authentication';
import { DatabaseContext } from '../database/database-context.js';
import { isUuid } from '../common/validators/uuid.js';
import { User } from './user.entity.js';

/**
 * Bearer access tokens. The user is loaded on every request, so a deleted
 * account stops working at once even while its access token is unexpired.
 */
@Injectable()
export class JwtAuthProvider extends JwtBearerProvider<User> {
  constructor(
    private readonly db: DatabaseContext,
    registry: AuthenticationRegistry,
  ) {
    super();
    registry.registerProvider(this);
  }

  protected async validate(claims: JwtClaims): Promise<User | null> {
    if (!isUuid(claims.sub)) return null;
    return this.db.global((manager) =>
      manager.findOne(User, { where: { id: claims.sub } }),
    );
  }
}
