import {
  generateApiKey,
  hashSecret,
  parseApiKey,
  secretMatches,
} from './api-key-format.js';

const PEPPER = 'p'.repeat(32);

describe('API key format', () => {
  it('generates a token that parses back into its parts', () => {
    const key = generateApiKey();
    expect(key.token).toMatch(/^acp_live_[0-9a-f]{16}_[A-Za-z0-9_-]{43}$/);
    expect(parseApiKey(key.token)).toEqual({
      keyId: key.keyId,
      secret: key.secret,
    });
  });

  it('generates a different key every time', () => {
    expect(generateApiKey().token).not.toBe(generateApiKey().token);
  });

  it.each([
    '',
    'acp_live_',
    `acp_test_0123456789abcdef_${'a'.repeat(43)}`,
    `acp_live_0123456789ABCDEF_${'a'.repeat(43)}`,
    `acp_live_0123456789abcdef_${'a'.repeat(42)}`,
    `acp_live_0123456789abcdef_${'a'.repeat(43)}x`,
  ])('rejects the malformed token %j', (token) => {
    expect(parseApiKey(token)).toBeNull();
  });

  it('matches only the secret it hashed, under the same pepper', () => {
    const hash = hashSecret('secret-one', PEPPER);
    expect(hash).toHaveLength(32);
    expect(secretMatches('secret-one', hash, PEPPER)).toBe(true);
    expect(secretMatches('secret-two', hash, PEPPER)).toBe(false);
    expect(secretMatches('secret-one', hash, 'q'.repeat(32))).toBe(false);
  });

  it('treats a stored hash of the wrong length as no match', () => {
    expect(secretMatches('secret-one', Buffer.alloc(16), PEPPER)).toBe(false);
  });
});
