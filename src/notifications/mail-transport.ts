import { InMemoryMailTransport, LogMailTransport, SmtpTransport } from '@nestjs/mail';
import type { Env } from '../config/env.schema.js';

/** Compartido por el módulo de correo y por las pruebas, que leen desde aquí lo que se envió. */
export const memoryMailbox = new InMemoryMailTransport();

export function mailTransportFor(env: Env) {
  switch (env.MAIL_TRANSPORT) {
    case 'smtp':
      if (!env.SMTP_URL) throw new Error('MAIL_TRANSPORT=smtp needs SMTP_URL');
      return new SmtpTransport({ url: env.SMTP_URL });
    case 'memory':
      return memoryMailbox;
    case 'log':
      return new LogMailTransport();
  }
}
