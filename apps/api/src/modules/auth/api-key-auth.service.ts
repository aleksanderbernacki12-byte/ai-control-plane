import { Inject, Injectable } from '@nestjs/common';
import { APP_CONFIG, type AppConfig } from '../../config/config.js';
import { parseApiKey, secretMatches } from './api-key-format.js';
import { API_KEY_LOOKUP, type ApiKeyLookup } from './api-key-lookup.js';
import { isRole } from './roles.js';
import type { TenantContext } from './tenant-context.js';

@Injectable()
export class ApiKeyAuthService {
  constructor(
    @Inject(API_KEY_LOOKUP) private readonly lookup: ApiKeyLookup,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async authenticate(
    token: string,
    now: Date = new Date(),
  ): Promise<TenantContext | null> {
    const parsed = parseApiKey(token);
    if (!parsed) {
      return null;
    }
    const record = await this.lookup.find(parsed.keyId);
    if (
      !record ||
      !secretMatches(
        parsed.secret,
        record.secret_hash,
        this.config.API_KEY_PEPPER,
      ) ||
      record.revoked_at !== null ||
      (record.expires_at !== null && record.expires_at <= now) ||
      record.tenant_status !== 'active' ||
      !isRole(record.role)
    ) {
      return null;
    }
    return {
      tenantId: record.tenant_id,
      apiKeyId: record.id,
      role: record.role,
    };
  }
}
