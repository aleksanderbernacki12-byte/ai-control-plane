import type { AppConfig } from '../../config/config.js';
import {
  type GeneratedApiKey,
  generateApiKey,
  hashSecret,
} from './api-key-format.js';
import type { ApiKeyLookup, ApiKeyRecord } from './api-key-lookup.js';
import { ApiKeyAuthService } from './api-key-auth.service.js';

const PEPPER = 'p'.repeat(32);
const NOW = new Date('2026-10-03T12:00:00Z');

const config: AppConfig = {
  PORT: 3000,
  DATABASE_URL: 'postgres://unused@localhost/unused',
  REDIS_URL: 'redis://localhost:6379',
  AI_SERVICE_URL: 'http://localhost:8000',
  INTERNAL_SERVICE_TOKEN: 'x'.repeat(32),
  API_KEY_PEPPER: PEPPER,
  PLATFORM_ADMIN_TOKEN: 'a'.repeat(32),
};

class FakeLookup implements ApiKeyLookup {
  calls = 0;
  constructor(private readonly records: Map<string, ApiKeyRecord>) {}
  find(keyId: string): Promise<ApiKeyRecord | null> {
    this.calls += 1;
    return Promise.resolve(this.records.get(keyId) ?? null);
  }
}

function setup(overrides: Partial<ApiKeyRecord> = {}): {
  key: GeneratedApiKey;
  lookup: FakeLookup;
  service: ApiKeyAuthService;
} {
  const key = generateApiKey();
  const record: ApiKeyRecord = {
    id: 'key-1',
    tenant_id: 'tenant-1',
    secret_hash: hashSecret(key.secret, PEPPER),
    role: 'admin',
    expires_at: null,
    revoked_at: null,
    tenant_status: 'active',
    ...overrides,
  };
  const lookup = new FakeLookup(new Map([[key.keyId, record]]));
  return { key, lookup, service: new ApiKeyAuthService(lookup, config) };
}

describe('ApiKeyAuthService', () => {
  it('returns the tenant context for a valid key', async () => {
    const { key, service } = setup();
    await expect(service.authenticate(key.token, NOW)).resolves.toEqual({
      tenantId: 'tenant-1',
      apiKeyId: 'key-1',
      role: 'admin',
    });
  });

  it('does not look up a malformed token', async () => {
    const { lookup, service } = setup();
    await expect(service.authenticate('nonsense', NOW)).resolves.toBeNull();
    expect(lookup.calls).toBe(0);
  });

  it('rejects an unknown key id', async () => {
    const { service } = setup();
    await expect(
      service.authenticate(generateApiKey().token, NOW),
    ).resolves.toBeNull();
  });

  it('rejects a wrong secret for a known key id', async () => {
    const { key, service } = setup();
    const other = generateApiKey();
    await expect(
      service.authenticate(`acp_live_${key.keyId}_${other.secret}`, NOW),
    ).resolves.toBeNull();
  });

  it.each<[string, Partial<ApiKeyRecord>]>([
    ['revoked', { revoked_at: new Date('2026-10-01T00:00:00Z') }],
    ['expired', { expires_at: NOW }],
    ['of a suspended tenant', { tenant_status: 'suspended' }],
    ['with an unknown role', { role: 'root' }],
  ])('rejects a key that is %s', async (_label, overrides) => {
    const { key, service } = setup(overrides);
    await expect(service.authenticate(key.token, NOW)).resolves.toBeNull();
  });

  it('accepts a key that expires in the future', async () => {
    const { key, service } = setup({
      expires_at: new Date('2026-10-04T00:00:00Z'),
    });
    await expect(service.authenticate(key.token, NOW)).resolves.not.toBeNull();
  });
});
