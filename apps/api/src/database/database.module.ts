import { Global, Inject, Module, type OnApplicationShutdown } from '@nestjs/common';
import { Kysely, PostgresDialect } from 'kysely';
import pg from 'pg';
import { APP_CONFIG, type AppConfig } from '../config/config.js';
import type { Database } from './database.types.js';

export const KYSELY = Symbol('KYSELY');

const CONNECTION_TIMEOUT_MS = 2000;

@Global()
@Module({
  providers: [
    {
      provide: KYSELY,
      inject: [APP_CONFIG],
      useFactory: (config: AppConfig) =>
        new Kysely<Database>({
          dialect: new PostgresDialect({
            pool: new pg.Pool({ connectionString: config.DATABASE_URL, connectionTimeoutMillis: CONNECTION_TIMEOUT_MS }),
          }),
        }),
    },
  ],
  exports: [KYSELY],
})
export class DatabaseModule implements OnApplicationShutdown {
  constructor(@Inject(KYSELY) private readonly database: Kysely<Database>) {}

  async onApplicationShutdown(): Promise<void> {
    await this.database.destroy();
  }
}
