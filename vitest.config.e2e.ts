import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['**/*.e2e-spec.ts'],
    globalSetup: ['./test/support/global-setup.ts'],
    // The application connects as its least-privileged role, so the tests
    // exercise row-level security the way production does.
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
      // Mail is captured in memory so tests can read what was sent.
      MAIL_TRANSPORT: 'memory',
      WHATSAPP_PROVIDER: 'memory',
      // Each suite makes hundreds of requests from one address; the limits are tested on their own.
      RATE_LIMIT_PER_MINUTE: '1000000',
      AUTH_RATE_LIMIT_PER_MINUTE: '1000000',
      REDIS_URL: process.env.TEST_REDIS_URL ?? 'redis://localhost:6379',
    },
    // One file at a time: the suites share one database.
    fileParallelism: false,
    // Background jobs (mail, reminders) are asynchronous; waits are polled.
    testTimeout: 30_000,
  },
});
