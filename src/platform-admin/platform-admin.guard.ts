import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { DomainError } from '../common/errors/domain.error.js';
import { isPlatformAdminEmail } from './platform-admin.js';

/** Solo el administrador de la plataforma pasa. Corre después de la autenticación. */
@Injectable()
export class PlatformAdminGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<{ user?: { email?: string } }>();
    if (!isPlatformAdminEmail(request.user?.email)) {
      throw new DomainError('NOT_PLATFORM_ADMIN', 'Solo el administrador de la plataforma puede hacer esto', 403);
    }
    return true;
  }
}
