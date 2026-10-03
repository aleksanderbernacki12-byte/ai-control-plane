import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { type Transaction, sql } from 'kysely';
import { APP_CONFIG, type AppConfig } from '../../config/config.js';
import type { Database } from '../../database/database.types.js';
import { TenantDatabase } from '../../database/tenant-database.js';
import { generateApiKey, hashSecret } from '../auth/api-key-format.js';
import { type Role, parseRole, roleAtLeast } from '../auth/roles.js';
import type { TenantContext } from '../auth/tenant-context.js';

export interface IssuedApiKey {
  id: string;
  name: string;
  role: Role;
  createdAt: Date;
  token: string;
}

export interface ApiKeySummary {
  id: string;
  name: string;
  role: Role;
  createdAt: Date;
  expiresAt: Date | null;
  revokedAt: Date | null;
}

@Injectable()
export class ApiKeysService {
  constructor(
    private readonly tenantDatabase: TenantDatabase,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  // Takes the caller's transaction so a new tenant and its first key commit together.
  async issue(
    transaction: Transaction<Database>,
    tenantId: string,
    name: string,
    role: Role,
  ): Promise<IssuedApiKey> {
    const key = generateApiKey();
    const row = await transaction
      .insertInto('api_keys')
      .values({
        tenant_id: tenantId,
        key_id: key.keyId,
        secret_hash: hashSecret(key.secret, this.config.API_KEY_PEPPER),
        name,
        role,
      })
      .returning(['id', 'created_at'])
      .executeTakeFirstOrThrow();
    return {
      id: row.id,
      name,
      role,
      createdAt: row.created_at,
      token: key.token,
    };
  }

  async create(
    tenant: TenantContext,
    name: string,
    role: Role,
  ): Promise<IssuedApiKey> {
    if (!roleAtLeast(tenant.role, role)) {
      throw new ForbiddenException(
        'cannot create a key with a higher role than your own',
      );
    }
    return this.tenantDatabase.withTenant(tenant.tenantId, (transaction) =>
      this.issue(transaction, tenant.tenantId, name, role),
    );
  }

  async list(tenant: TenantContext): Promise<ApiKeySummary[]> {
    const rows = await this.tenantDatabase.withTenant(
      tenant.tenantId,
      (transaction) =>
        transaction
          .selectFrom('api_keys')
          .select([
            'id',
            'name',
            'role',
            'created_at',
            'expires_at',
            'revoked_at',
          ])
          // Also filtered in code so isolation does not rest on RLS alone (ARCHITECTURE §7).
          .where('tenant_id', '=', tenant.tenantId)
          .orderBy('created_at')
          .execute(),
    );
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      role: parseRole(row.role),
      createdAt: row.created_at,
      expiresAt: row.expires_at,
      revokedAt: row.revoked_at,
    }));
  }

  async revoke(tenant: TenantContext, apiKeyId: string): Promise<void> {
    await this.tenantDatabase.withTenant(
      tenant.tenantId,
      async (transaction) => {
        const target = await transaction
          .selectFrom('api_keys')
          .select(['id', 'role', 'revoked_at', 'expires_at'])
          .where('id', '=', apiKeyId)
          .where('tenant_id', '=', tenant.tenantId)
          .executeTakeFirst();
        if (!target) {
          throw new NotFoundException('API key not found');
        }
        if (!roleAtLeast(tenant.role, parseRole(target.role))) {
          throw new ForbiddenException(
            'cannot revoke a key with a higher role than your own',
          );
        }

        const isActiveOwnerKey =
          target.role === 'owner' &&
          target.revoked_at === null &&
          (target.expires_at === null || target.expires_at > new Date());
        if (isActiveOwnerKey) {
          // The row lock serializes owners revoking each other, so the last owner key cannot be lost to a race.
          const activeOwnerKeys = await transaction
            .selectFrom('api_keys')
            .select('id')
            .where('tenant_id', '=', tenant.tenantId)
            .where('role', '=', 'owner')
            .where('revoked_at', 'is', null)
            .where((eb) =>
              eb.or([
                eb('expires_at', 'is', null),
                eb('expires_at', '>', sql<Date>`now()`),
              ]),
            )
            .orderBy('id')
            .forUpdate()
            .execute();
          if (!activeOwnerKeys.some((key) => key.id !== apiKeyId)) {
            throw new ConflictException('cannot revoke the last owner key');
          }
        }

        await transaction
          .updateTable('api_keys')
          .set({ revoked_at: sql`coalesce(revoked_at, now())` })
          .where('id', '=', apiKeyId)
          .where('tenant_id', '=', tenant.tenantId)
          .execute();
      },
    );
  }
}
