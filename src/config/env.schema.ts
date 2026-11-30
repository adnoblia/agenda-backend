import { z } from 'zod';

const csvList = z
  .string()
  .default('')
  .transform((value) =>
    value
      .split(',')
      .map((item) => item.trim())
      .filter((item) => item.length > 0),
  );

export const envSchema = z.object({
  NODE_ENV: z
    .enum(['development', 'test', 'production'])
    .default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  DATABASE_SSL: z.stringbool().default(false),
  /** Owner role used only by migrations. Falls back to DATABASE_URL. */
  MIGRATION_DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }).optional(),
  /** HS256 signing key for access tokens: at least 32 bytes. */
  JWT_SECRET: z.string().min(32),
  CORS_ORIGINS: csvList,
  TRUST_PROXY: z.coerce.number().int().min(0).default(0),
  APP_URL: z.url().default('http://localhost:3000'),
  REDIS_URL: z.url({ protocol: /^rediss?$/ }).default('redis://localhost:6379'),
  /** Requests per minute per client address, on every route. */
  RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(1).default(120),
  /** Requests per minute per client address on sign-in, sign-up and token routes. */
  AUTH_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(1).default(10),
  /** Runs the queue workers, the outbox relay and the schedulers in this process. */
  WORKERS_ENABLED: z.stringbool().default(true),
  /** smtp: deliver. log: write messages to the log (development). memory: keep them in process (tests). */
  MAIL_TRANSPORT: z.enum(['smtp', 'log', 'memory']).default('log'),
  SMTP_URL: z.url().optional(),
  MAIL_FROM: z.string().min(3).max(200).default('Agenda <no-reply@localhost>'),
  /** meta: WhatsApp Cloud API. log: write messages to the log (development). memory: keep them in process (tests). */
  WHATSAPP_PROVIDER: z.enum(['meta', 'log', 'memory']).default('log'),
  /** Permanent or system-user token of the Meta app, for WHATSAPP_PROVIDER=meta. */
  WHATSAPP_ACCESS_TOKEN: z.string().min(1).optional(),
  /** The phone number id of the WhatsApp Business number that sends the messages. */
  WHATSAPP_PHONE_NUMBER_ID: z.string().min(1).optional(),
  /** Language code of the approved message templates, e.g. es_AR. */
  WHATSAPP_TEMPLATE_LANGUAGE: z.string().min(2).max(10).default('es_AR'),
});

export type Env = z.infer<typeof envSchema>;

/**
 * Validates `process.env` once at boot. A missing or malformed variable stops
 * the app before it accepts a single request.
 */
export function validateEnv(raw: Record<string, unknown>): Env {
  const result = envSchema.safeParse(raw);
  if (!result.success) {
    const issues = result.error.issues
      .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid environment configuration: ${issues}`);
  }
  return result.data;
}
