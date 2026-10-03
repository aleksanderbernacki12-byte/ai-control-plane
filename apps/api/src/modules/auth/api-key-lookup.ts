import { Inject, Injectable } from '@nestjs/common';
import { type Kysely, sql } from 'kysely';
import { KYSELY } from '../../database/database.tokens.js';
import type { Database } from '../../database/database.types.js';

export interface ApiKeyRecord {
  id: string;
  tenant_id: string;
  secret_hash: Buffer;
  role: string;
  expires_at: Date | null;
  revoked_at: Date | null;
  tenant_status: string;
}

export interface ApiKeyLookup {
  find(keyId: string): Promise<ApiKeyRecord | null>;
}

export const API_KEY_LOOKUP = Symbol('API_KEY_LOOKUP');

@Injectable()
export class PostgresApiKeyLookup implements ApiKeyLookup {
  constructor(@Inject(KYSELY) private readonly database: Kysely<Database>) {}

  // Runs before any tenant is known, through the one function allowed to look across tenants (ADR 0008).
  async find(keyId: string): Promise<ApiKeyRecord | null> {
    const result = await sql<ApiKeyRecord>`
      select id, tenant_id, secret_hash, role, expires_at, revoked_at, tenant_status
      from control.find_api_key(${keyId})
    `.execute(this.database);
    return result.rows[0] ?? null;
  }
}
