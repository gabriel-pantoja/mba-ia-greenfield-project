import { DataSource } from 'typeorm';
import { User } from '../users/entities/user.entity';
import { Channel } from '../channels/entities/channel.entity';
import { RefreshToken } from '../auth/entities/refresh-token.entity';
import { VerificationToken } from '../auth/entities/verification-token.entity';
import { Video } from '../videos/entities/video.entity';
import { CreateUsersAndChannels1775687773260 } from './migrations/1775687773260-CreateUsersAndChannels';
import { CreateAuthTokens1777579850478 } from './migrations/1777579850478-CreateAuthTokens';
import { CreateVideos1798646518406 } from './migrations/1798646518406-CreateVideos';
import { createTestDataSource } from '../test/create-test-data-source';

const MANAGED_TABLES = [
  'channels',
  'refresh_tokens',
  'users',
  'verification_tokens',
  'videos',
];

const MANAGED_TYPES = [
  'verification_tokens_type_enum',
  'videos_processing_status_enum',
  'videos_publication_status_enum',
];

describe('Database migrations (integration)', () => {
  let dataSource: DataSource;

  const existing = async (query: string, names: string[]) => {
    const rows = await dataSource.query<{ name: string }[]>(query, [names]);
    return rows.map((row) => row.name);
  };
  const existingTables = () =>
    existing(
      `SELECT table_name AS name FROM information_schema.tables
       WHERE table_schema = 'public' AND table_name = ANY($1::text[])
       ORDER BY table_name`,
      MANAGED_TABLES,
    );
  const existingTypes = () =>
    existing(
      `SELECT typname AS name FROM pg_type
       WHERE typname = ANY($1::text[]) ORDER BY typname`,
      MANAGED_TYPES,
    );

  beforeAll(async () => {
    dataSource = createTestDataSource(
      [User, Channel, RefreshToken, VerificationToken, Video],
      {
        synchronize: false,
        migrations: [
          CreateUsersAndChannels1775687773260,
          CreateAuthTokens1777579850478,
          CreateVideos1798646518406,
        ],
      },
    );

    await dataSource.initialize();

    for (const table of [...MANAGED_TABLES, 'migrations']) {
      await dataSource.query(`DROP TABLE IF EXISTS "${table}" CASCADE`);
    }
    // Dropping a table keeps its enum type, which would break the next run
    for (const type of MANAGED_TYPES) {
      await dataSource.query(`DROP TYPE IF EXISTS "${type}"`);
    }
  });

  afterAll(async () => {
    // The second test reverts everything; leave the shared DB fully migrated
    await dataSource.runMigrations();
    await dataSource.destroy();
  });

  it('should apply all migrations on an empty database', async () => {
    const ranMigrations = await dataSource.runMigrations();

    expect(ranMigrations).toHaveLength(3);
    expect(await existingTables()).toEqual(MANAGED_TABLES);
    expect(await existingTypes()).toEqual(MANAGED_TYPES);
  });

  it('should revert all migrations without leftovers', async () => {
    await dataSource.undoLastMigration();
    await dataSource.undoLastMigration();
    await dataSource.undoLastMigration();

    expect(await existingTables()).toEqual([]);
    expect(await existingTypes()).toEqual([]);
  });
});
