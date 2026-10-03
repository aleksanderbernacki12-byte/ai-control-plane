import { randomUUID } from 'node:crypto';
import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { TenantDatabase } from '../../database/tenant-database.js';
import {
  ApiKeysService,
  type IssuedApiKey,
} from '../api-keys/api-keys.service.js';

export interface TenantSummary {
  id: string;
  name: string;
  slug: string;
}

const UNIQUE_VIOLATION = '23505';

const SLUG_CONSTRAINT = 'tenants_slug_key';

function isSlugTaken(error: unknown): boolean {
  return (
    error instanceof Error &&
    'code' in error &&
    error.code === UNIQUE_VIOLATION &&
    'constraint' in error &&
    error.constraint === SLUG_CONSTRAINT
  );
}

@Injectable()
export class TenantsService {
  constructor(
    private readonly tenantDatabase: TenantDatabase,
    private readonly apiKeys: ApiKeysService,
  ) {}

  async createWithOwnerKey(
    name: string,
    slug: string,
  ): Promise<{ tenant: TenantSummary; apiKey: IssuedApiKey }> {
    const tenantId = randomUUID();
    try {
      // The platform admin acts inside the new tenant's own context, so no role needs to bypass RLS (ADR 0008).
      return await this.tenantDatabase.withTenant(
        tenantId,
        async (transaction) => {
          const tenant = await transaction
            .insertInto('tenants')
            .values({ id: tenantId, name, slug })
            .returning(['id', 'name', 'slug'])
            .executeTakeFirstOrThrow();
          const apiKey = await this.apiKeys.issue(
            transaction,
            tenantId,
            'owner',
            'owner',
          );
          return { tenant, apiKey };
        },
      );
    } catch (error) {
      if (isSlugTaken(error)) {
        throw new ConflictException(`slug ${slug} is taken`);
      }
      throw error;
    }
  }

  async get(tenantId: string): Promise<TenantSummary> {
    const tenant = await this.tenantDatabase.withTenant(
      tenantId,
      (transaction) =>
        transaction
          .selectFrom('tenants')
          .select(['id', 'name', 'slug'])
          .where('id', '=', tenantId)
          .executeTakeFirst(),
    );
    if (!tenant) {
      throw new NotFoundException('tenant not found');
    }
    return tenant;
  }
}
