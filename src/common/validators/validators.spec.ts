import { isValidTimezone } from './timezone.js';
import { isUuid } from './uuid.js';
import { isPgError, pgErrorCode, PG_UNIQUE_VIOLATION } from '../../database/pg-errors.js';

describe('isValidTimezone', () => {
  it.each(['America/Argentina/Buenos_Aires', 'America/Santiago', 'Europe/Madrid', 'UTC'])(
    'accepts %s',
    (zone) => expect(isValidTimezone(zone)).toBe(true),
  );

  it.each(['Mars/Olympus', 'GMT+3', '', 'Buenos Aires'])('rejects %s', (zone) =>
    expect(isValidTimezone(zone)).toBe(false),
  );
});

describe('isUuid', () => {
  it('accepts a canonical uuid, any case', () => {
    expect(isUuid('5f1c2a0e-9b7d-4c3e-8a1f-0123456789ab')).toBe(true);
    expect(isUuid('5F1C2A0E-9B7D-4C3E-8A1F-0123456789AB')).toBe(true);
  });

  it.each(['', 'not-a-uuid', 'hPDvNeNak1klrFnmY5-piQ', 42, null, undefined])(
    'rejects %p before it reaches PostgreSQL',
    (value) => expect(isUuid(value)).toBe(false),
  );
});

describe('pg error codes', () => {
  it('reads the SQLSTATE from a TypeORM QueryFailedError', () => {
    const error = Object.assign(new Error('duplicate key'), {
      driverError: { code: PG_UNIQUE_VIOLATION },
    });
    expect(pgErrorCode(error)).toBe('23505');
    expect(isPgError(error, PG_UNIQUE_VIOLATION)).toBe(true);
  });

  it('reads the SQLSTATE copied onto the error itself', () => {
    expect(pgErrorCode(Object.assign(new Error('x'), { code: '23P01' }))).toBe('23P01');
  });

  it('returns undefined for anything else', () => {
    expect(pgErrorCode(new Error('plain'))).toBeUndefined();
    expect(pgErrorCode('string')).toBeUndefined();
    expect(pgErrorCode(null)).toBeUndefined();
  });
});
