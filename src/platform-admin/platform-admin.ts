import { env } from '../config/env.js';

/** ¿Es este correo el de un administrador de la plataforma? Lo decide PLATFORM_ADMIN_EMAILS. */
export function isPlatformAdminEmail(email: string | null | undefined): boolean {
  return !!email && env.PLATFORM_ADMIN_EMAILS.includes(email.trim().toLowerCase());
}
