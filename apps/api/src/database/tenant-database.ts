import { Inject, Injectable } from '@nestjs/common';
import { type Kysely, type Transaction, sql } from 'kysely';
import { KYSELY } from './database.tokens.js';
import type { Database } from './database.types.js';

@Injectable()
export class TenantDatabase {
  constructor(@Inject(KYSELY) private readonly database: Kysely<Database>) {}

  // RLS reads app.tenant_id; set_config(..., true) scopes it to this transaction only (ADR 0004).
  async withTenant<T>(
    tenantId: string,
    work: (transaction: Transaction<Database>) => Promise<T>,
  ): Promise<T> {
    return this.database.transaction().execute(async (transaction) => {
      await sql`select set_config('app.tenant_id', ${tenantId}, true)`.execute(
        transaction,
      );
      return work(transaction);
    });
  }
}
