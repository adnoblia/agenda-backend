import { InMemoryMailTransport, LogMailTransport, SmtpTransport } from '@nestjs/mail';
import type { Env } from '../config/env.schema.js';

/** Compartido by el mail module and by tests, which read what was sent from it. */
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
