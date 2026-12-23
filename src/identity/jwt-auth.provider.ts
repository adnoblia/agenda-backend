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
 * Tokens de acceso Bearer. El usuario se carga en cada solicitud, así una cuenta
 * eliminada deja de funcionar al instante aunque su token de acceso no haya vencido.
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
    const user = await this.db.global((manager) =>
      manager.findOne(User, { where: { id: claims.sub } }),
    );
    return user && !user.disabledAt ? user : null;
  }
}
