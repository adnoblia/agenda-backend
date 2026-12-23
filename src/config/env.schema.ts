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
  /** Rol propietario usado solo por las migraciones. Si falta, se usa DATABASE_URL. */
  MIGRATION_DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }).optional(),
  /** Clave de firma HS256 de los tokens de acceso: al menos 32 bytes. */
  JWT_SECRET: z.string().min(32),
  CORS_ORIGINS: csvList,
  TRUST_PROXY: z.coerce.number().int().min(0).default(0),
  APP_URL: z.url().default('http://localhost:3000'),
  REDIS_URL: z.url({ protocol: /^rediss?$/ }).default('redis://localhost:6379'),
  /** Solicitudes por minuto por dirección de cliente, en cada ruta. */
  RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(1).default(120),
  /** Solicitudes por minuto por dirección de cliente en las rutas de inicio de sesión, registro y tokens. */
  AUTH_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(1).default(10),
  /** Ejecuta en este proceso los workers de la cola, el relay del outbox y los programadores. */
  WORKERS_ENABLED: z.stringbool().default(true),
  /** smtp: entregar. log: escribir los mensajes en el registro (desarrollo). memory: guardarlos en el proceso (pruebas). */
  MAIL_TRANSPORT: z.enum(['smtp', 'log', 'memory']).default('log'),
  SMTP_URL: z.url().optional(),
  MAIL_FROM: z.string().min(3).max(200).default('Agenda <no-reply@localhost>'),
  /** meta: API de WhatsApp en la nube. log: escribir los mensajes en el registro (desarrollo). memory: guardarlos en el proceso (pruebas). */
  WHATSAPP_PROVIDER: z.enum(['meta', 'log', 'memory']).default('log'),
  /** Token permanente o de usuario de sistema de la app de Meta, para WHATSAPP_PROVIDER=meta. */
  WHATSAPP_ACCESS_TOKEN: z.string().min(1).optional(),
  /** El id del número de teléfono de WhatsApp Business que envía los mensajes. */
  WHATSAPP_PHONE_NUMBER_ID: z.string().min(1).optional(),
  /** Código de idioma de las plantillas de mensajes aprobadas, p. ej. es_AR. */
  WHATSAPP_TEMPLATE_LANGUAGE: z.string().min(2).max(10).default('es_AR'),
  /** Correos (separados por comas) de quienes administran la plataforma. Vacío: nadie. */
  PLATFORM_ADMIN_EMAILS: csvList.transform((emails) => emails.map((email) => email.toLowerCase())),
});

export type Env = z.infer<typeof envSchema>;

/**
 * Valida `process.env` una sola vez al arrancar. Una variable faltante o mal formada
 * detiene la aplicación antes de que acepte una sola solicitud.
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
