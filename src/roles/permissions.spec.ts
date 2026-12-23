import { PERMISSIONS, ROLE_ASSIGNABLE_PERMISSIONS, SEEDED_ROLES, type Permission } from './permissions.js';
import { assertAssignable } from './roles.service.js';

const seeded = (key: string) => {
  const role = SEEDED_ROLES.find((r) => r.systemKey === key);
  if (!role) throw new Error(`no seeded role ${key}`);
  return role;
};

describe('permission catalogue', () => {
  it('has no duplicate permissions', () => {
    expect(new Set(PERMISSIONS).size).toBe(PERMISSIONS.length);
  });

  it('gives the owner every permission, so a business cannot lock itself out', () => {
    expect([...seeded('owner').permissions].sort()).toEqual([...PERMISSIONS].sort());
  });

  it('gives an employee only their own agenda, and nothing else', () => {
    expect([...seeded('employee').permissions]).toEqual(['bookings.read.own']);
  });

  it('only seeds the owner and the employee', () => {
    expect(SEEDED_ROLES.map((r) => r.systemKey).sort()).toEqual(['employee', 'owner']);
  });

  it('lets a business assign only own-agenda permissions to its roles', () => {
    expect([...ROLE_ASSIGNABLE_PERMISSIONS].sort()).toEqual(['bookings.confirm.own', 'bookings.read.own']);
    expect(() => assertAssignable(['bookings.read.own', 'bookings.confirm.own'])).not.toThrow();
    expect(() => assertAssignable([])).not.toThrow();
  });

  it('refuses to give a role any permission outside that list', () => {
    const refused: Permission[] = ['staff.manage', 'bookings.manage.own', 'schedules.manage.own'];
    for (const permission of refused) {
      expect(() => assertAssignable([permission])).toThrow(expect.objectContaining({ errorCode: 'PERMISSION_NOT_ASSIGNABLE' }));
    }
  });

  it('only uses catalogue entries in seeded roles', () => {
    for (const role of SEEDED_ROLES) {
      for (const permission of role.permissions) {
        expect(PERMISSIONS).toContain(permission);
      }
    }
  });
});
