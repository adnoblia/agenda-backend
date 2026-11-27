import { PERMISSIONS, SEEDED_ROLES, type Permission } from './permissions.js';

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

  it('keeps payments out of the admin role by default', () => {
    expect(seeded('admin').permissions).not.toContain('payments.manage');
    expect(seeded('admin').permissions).toContain('staff.manage');
  });

  it('limits a professional to their own agenda and bookings', () => {
    const pro: readonly Permission[] = seeded('professional').permissions;
    expect(pro).toEqual(
      expect.arrayContaining(['schedules.manage.own', 'bookings.read.own', 'bookings.manage.own']),
    );
    expect(pro.some((p) => p.endsWith('.any'))).toBe(false);
    expect(pro).not.toContain('staff.manage');
  });

  it('only uses catalogue entries in seeded roles', () => {
    for (const role of SEEDED_ROLES) {
      for (const permission of role.permissions) {
        expect(PERMISSIONS).toContain(permission);
      }
    }
  });
});
