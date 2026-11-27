import { createExceptionSchema, replaceWorkingHoursSchema } from './schedules.schemas.js';

describe('replaceWorkingHoursSchema', () => {
  it('accepts split days and a block ending at midnight', () => {
    const result = replaceWorkingHoursSchema.safeParse({
      hours: [
        { weekday: 1, start: '09:00', end: '13:00' },
        { weekday: 1, start: '15:00', end: '19:00' },
        { weekday: 7, start: '18:00', end: '24:00' },
      ],
    });
    expect(result.success).toBe(true);
  });

  it('rejects weekday 0 and 8', () => {
    for (const weekday of [0, 8]) {
      expect(
        replaceWorkingHoursSchema.safeParse({ hours: [{ weekday, start: '09:00', end: '10:00' }] }).success,
      ).toBe(false);
    }
  });

  it('rejects a block whose start is not before its end', () => {
    expect(
      replaceWorkingHoursSchema.safeParse({ hours: [{ weekday: 2, start: '10:00', end: '10:00' }] }).success,
    ).toBe(false);
  });
});

describe('createExceptionSchema', () => {
  const base = { kind: 'vacation', startsAt: '2027-01-02T00:00:00-03:00', endsAt: '2027-01-05T00:00:00-03:00' };

  it('accepts a business-wide exception with resourceId null', () => {
    expect(createExceptionSchema.safeParse({ ...base, resourceId: null }).success).toBe(true);
  });

  it('requires an offset on the timestamps (no ambiguous local times)', () => {
    expect(
      createExceptionSchema.safeParse({ ...base, startsAt: '2027-01-02T00:00:00', endsAt: '2027-01-05T00:00:00' }).success,
    ).toBe(false);
  });

  it('rejects an unknown kind', () => {
    expect(createExceptionSchema.safeParse({ ...base, kind: 'party' }).success).toBe(false);
  });
});
