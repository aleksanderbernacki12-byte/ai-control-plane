import {
  Global,
  Inject,
  Logger,
  Module,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { Kysely, PostgresDialect } from 'kysely';
import pg from 'pg';
import { APP_CONFIG, type AppConfig } from '../config/config.js';
import { KYSELY } from './database.tokens.js';
import type { Database } from './database.types.js';
import { TenantDatabase } from './tenant-database.js';

export { KYSELY } from './database.tokens.js';

const CONNECTION_TIMEOUT_MS = 2000;
const QUERY_TIMEOUT_MS = 2000;

export function createDatabasePool(config: AppConfig): pg.Pool {
  const logger = new Logger('Database');
  const pool = new pg.Pool({
    connectionString: config.DATABASE_URL,
    connectionTimeoutMillis: CONNECTION_TIMEOUT_MS,
    query_timeout: QUERY_TIMEOUT_MS,
  });
  pool.on('error', (error: Error) =>
    logger.warn(`idle client error: ${error.message}`),
  );
  return pool;
}

@Global()
@Module({
  providers: [
    {
      provide: KYSELY,
      inject: [APP_CONFIG],
      useFactory: (config: AppConfig) =>
        new Kysely<Database>({
          dialect: new PostgresDialect({ pool: createDatabasePool(config) }),
        }),
    },
    TenantDatabase,
  ],
  exports: [KYSELY, TenantDatabase],
})
export class DatabaseModule implements OnApplicationShutdown {
  constructor(@Inject(KYSELY) private readonly database: Kysely<Database>) {}

  async onApplicationShutdown(): Promise<void> {
    await this.database.destroy();
  }
}
