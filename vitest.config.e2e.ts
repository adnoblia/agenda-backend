import { defineConfig } from 'vitest/config';

/** Correo del administrador de la plataforma en esta ejecución (ver PLATFORM_ADMIN_EMAILS). */
const PLATFORM_ADMIN = `plataforma-${Date.now().toString(36)}@example.test`;

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['**/*.e2e-spec.ts'],
    globalSetup: ['./test/support/global-setup.ts'],
    // La aplicación se conecta con su rol de menos privilegios, así las pruebas
    // ejercitan la seguridad a nivel de fila igual que en producción.
    env: {
      NODE_ENV: 'test',
      DATABASE_URL:
        process.env.TEST_DATABASE_URL ??
        'postgres://agenda_app:agenda_app@localhost:5435/agenda_test',
      TEST_MIGRATION_DATABASE_URL:
        process.env.TEST_MIGRATION_DATABASE_URL ??
        'postgres://agenda:agenda@localhost:5435/agenda_test',
      JWT_SECRET: 'test-secret-that-is-definitely-longer-than-32-bytes',
      CORS_ORIGINS: 'http://localhost:5173',
      // El correo se captura en memoria para que las pruebas puedan leer lo que se envió.
      MAIL_TRANSPORT: 'memory',
      WHATSAPP_PROVIDER: 'memory',
      // Cada suite hace cientos de solicitudes desde una misma dirección; los límites se prueban por separado.
      RATE_LIMIT_PER_MINUTE: '1000000',
      AUTH_RATE_LIMIT_PER_MINUTE: '1000000',
      REDIS_URL: process.env.TEST_REDIS_URL ?? 'redis://localhost:6379',
      PLATFORM_ADMIN_EMAILS: PLATFORM_ADMIN,
    },
    // Un archivo a la vez: las suites comparten una sola base de datos.
    fileParallelism: false,
    // Las tareas en segundo plano (correo, recordatorios) son asíncronas; las esperas se sondean.
    testTimeout: 30_000,
  },
});
