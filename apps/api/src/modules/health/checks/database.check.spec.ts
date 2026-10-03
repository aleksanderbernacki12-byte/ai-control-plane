import { Kysely, PostgresDialect } from 'kysely';
import type { AppConfig } from '../../../config/config.js';
import { createDatabasePool } from '../../../database/database.module.js';
import type { Database } from '../../../database/database.types.js';
import { DatabaseCheck } from './database.check.js';

const closedPortConfig = {
  DATABASE_URL: 'postgres://user:password@127.0.0.1:1/db',
} as AppConfig;

describe('DatabaseCheck', () => {
  it('fails within 2500 ms when the database is unreachable', async () => {
    const pool = createDatabasePool(closedPortConfig);
    const database = new Kysely<Database>({
      dialect: new PostgresDialect({ pool }),
    });
    const startedAt = performance.now();
    const outcome = await new DatabaseCheck(database).isUp().catch(() => false);
    const elapsedMs = performance.now() - startedAt;
    await database.destroy();
    expect(outcome).toBe(false);
    expect(elapsedMs).toBeLessThan(2500);
  });

  it('survives an error on an idle pooled client', async () => {
    const pool = createDatabasePool(closedPortConfig);
    expect(() =>
      pool.emit('error', new Error('terminating connection')),
    ).not.toThrow();
    await pool.end();
  });
});
