import { DataSource } from 'typeorm';
import { InitExtensions1796000000000 } from '../../src/database/migrations/1796000000000-InitExtensions.js';
import { CoreSchema1796000000001 } from '../../src/database/migrations/1796000000001-CoreSchema.js';
import { RowLevelSecurity1796000000002 } from '../../src/database/migrations/1796000000002-RowLevelSecurity.js';
import { RefreshFamilyIds1796000000003 } from '../../src/database/migrations/1796000000003-RefreshFamilyIds.js';
import { Catalog1796000000004 } from '../../src/database/migrations/1796000000004-Catalog.js';
import { CatalogRowLevelSecurity1796000000005 } from '../../src/database/migrations/1796000000005-CatalogRowLevelSecurity.js';
import { Bookings1796000000006 } from '../../src/database/migrations/1796000000006-Bookings.js';
import { BookingsRowLevelSecurity1796000000007 } from '../../src/database/migrations/1796000000007-BookingsRowLevelSecurity.js';
import { Notifications1796000000008 } from '../../src/database/migrations/1796000000008-Notifications.js';
import { AccountLifecycle1796000000009 } from '../../src/database/migrations/1796000000009-AccountLifecycle.js';
import { Locations1796000000010 } from '../../src/database/migrations/1796000000010-Locations.js';
import { ServiceCategory1796000000011 } from '../../src/database/migrations/1796000000011-ServiceCategory.js';
import { RoleServices1796000000012 } from '../../src/database/migrations/1796000000012-RoleServices.js';
import { BookingPolicies1796000000013 } from '../../src/database/migrations/1796000000013-BookingPolicies.js';
import { PlatformLocks1796000000014 } from '../../src/database/migrations/1796000000014-PlatformLocks.js';

/**
 * Pone al día la base de datos de e2e antes de que se ejecute cualquier suite, con el rol
 * propietario (el rol de la aplicación no puede cambiar el esquema). Idempotente.
 */
export default async function setup(): Promise<void> {
  const url =
    process.env.TEST_MIGRATION_DATABASE_URL ??
    'postgres://agenda:agenda@localhost:5435/agenda_test';

  const dataSource = new DataSource({
    type: 'postgres',
    url,
    migrations: [
      InitExtensions1796000000000,
      CoreSchema1796000000001,
      RowLevelSecurity1796000000002,
      RefreshFamilyIds1796000000003,
      Catalog1796000000004,
      CatalogRowLevelSecurity1796000000005,
      Bookings1796000000006,
      BookingsRowLevelSecurity1796000000007,
      Notifications1796000000008,
      AccountLifecycle1796000000009,
      Locations1796000000010,
      ServiceCategory1796000000011,
      RoleServices1796000000012,
      BookingPolicies1796000000013,
      PlatformLocks1796000000014,
    ],
    migrationsTableName: 'migrations',
  });
  await dataSource.initialize();
  try {
    await dataSource.runMigrations({ transaction: 'all' });
  } finally {
    await dataSource.destroy();
  }
}
