import { Inject, Injectable } from '@nestjs/common';
import { type Kysely, sql } from 'kysely';
import { KYSELY } from '../../../database/database.module.js';
import type { Database } from '../../../database/database.types.js';
import type { HealthCheck } from '../health-check.js';

@Injectable()
export class DatabaseCheck implements HealthCheck {
  readonly name = 'database';

  constructor(@Inject(KYSELY) private readonly database: Kysely<Database>) {}

  async isUp(): Promise<boolean> {
    await sql`select 1`.execute(this.database);
    return true;
  }
}
