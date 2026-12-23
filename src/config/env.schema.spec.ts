import { validateEnv } from './env.schema.js';

const valid = {
  DATABASE_URL: 'postgres://agenda:secret@localhost:5432/agenda',
  JWT_SECRET: 'a-test-secret-of-at-least-thirty-two-bytes',
};

describe('validateEnv', () => {
  it('applies defaults for optional variables', () => {
    const env = validateEnv(valid);

    expect(env.NODE_ENV).toBe('development');
    expect(env.PORT).toBe(3000);
    expect(env.DATABASE_SSL).toBe(false);
    expect(env.CORS_ORIGINS).toEqual([]);
    expect(env.TRUST_PROXY).toBe(0);
  });

  it('coerces PORT from a string to a number', () => {
    expect(validateEnv({ ...valid, PORT: '8080' }).PORT).toBe(8080);
  });

  it('splits CORS_ORIGINS into a clean list', () => {
    const env = validateEnv({
      ...valid,
      CORS_ORIGINS: ' https://a.app , https://b.app,,',
    });

    expect(env.CORS_ORIGINS).toEqual(['https://a.app', 'https://b.app']);
  });

  it('parses DATABASE_SSL as a boolean string', () => {
    expect(validateEnv({ ...valid, DATABASE_SSL: 'true' }).DATABASE_SSL).toBe(
      true,
    );
    expect(validateEnv({ ...valid, DATABASE_SSL: 'false' }).DATABASE_SSL).toBe(
      false,
    );
  });

  it('refuses a JWT secret shorter than 32 bytes', () => {
    expect(() => validateEnv({ ...valid, JWT_SECRET: 'too-short' })).toThrow(/JWT_SECRET/);
  });

  it('refuses to boot without a database URL', () => {
    expect(() => validateEnv({})).toThrow(/DATABASE_URL/);
  });

  it('refuses a DATABASE_URL that is not a postgres URL', () => {
    expect(() =>
      validateEnv({ DATABASE_URL: 'mysql://user@localhost/db' }),
    ).toThrow(/DATABASE_URL/);
  });

  it('refuses an unknown NODE_ENV', () => {
    expect(() => validateEnv({ ...valid, NODE_ENV: 'staging' })).toThrow(
      /NODE_ENV/,
    );
  });

  it('reads the platform admins from a comma list, in lower case, and defaults to nobody', () => {
    expect(validateEnv(valid).PLATFORM_ADMIN_EMAILS).toEqual([]);
    expect(validateEnv({ ...valid, PLATFORM_ADMIN_EMAILS: ' Ana@Example.com, dueno@example.com ' }).PLATFORM_ADMIN_EMAILS).toEqual([
      'ana@example.com',
      'dueno@example.com',
    ]);
  });
});
