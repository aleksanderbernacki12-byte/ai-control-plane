import { loadConfig } from './config.js';

const valid = {
  DATABASE_URL: 'postgres://api_app:secret@postgres:5432/control_plane',
  REDIS_URL: 'redis://redis:6379',
  AI_SERVICE_URL: 'http://ai-service:8000',
  INTERNAL_SERVICE_TOKEN: 'x'.repeat(32),
  API_KEY_PEPPER: 'p'.repeat(32),
  PLATFORM_ADMIN_TOKEN: 'a'.repeat(32),
};

describe('loadConfig', () => {
  it('defaults the port to 3000', () => {
    expect(loadConfig(valid).PORT).toBe(3000);
  });

  it('reads the port from the environment', () => {
    expect(loadConfig({ ...valid, PORT: '4100' }).PORT).toBe(4100);
  });

  it('rejects a short internal service token', () => {
    expect(() =>
      loadConfig({ ...valid, INTERNAL_SERVICE_TOKEN: 'short' }),
    ).toThrow(/INTERNAL_SERVICE_TOKEN/);
  });

  it('rejects a short API key pepper', () => {
    expect(() => loadConfig({ ...valid, API_KEY_PEPPER: 'short' })).toThrow(
      /API_KEY_PEPPER/,
    );
  });

  it('rejects a short platform admin token', () => {
    expect(() =>
      loadConfig({ ...valid, PLATFORM_ADMIN_TOKEN: 'short' }),
    ).toThrow(/PLATFORM_ADMIN_TOKEN/);
  });

  it('rejects a missing database url', () => {
    const { DATABASE_URL: _omitted, ...withoutDatabase } = valid;
    expect(() => loadConfig(withoutDatabase)).toThrow(/DATABASE_URL/);
  });

  it('rejects a database url with the wrong protocol', () => {
    expect(() =>
      loadConfig({
        ...valid,
        DATABASE_URL: 'http://postgres:5432/control_plane',
      }),
    ).toThrow(/DATABASE_URL/);
  });

  it('rejects a port above 65535', () => {
    expect(() => loadConfig({ ...valid, PORT: '70000' })).toThrow(/PORT/);
  });

  it('does not echo the rejected token in the error message', () => {
    const rejectedToken = 'secret-but-short';
    let message = '';
    try {
      loadConfig({ ...valid, INTERNAL_SERVICE_TOKEN: rejectedToken });
    } catch (error) {
      message = String(error instanceof Error ? error.message : error);
    }
    expect(message).toContain('INTERNAL_SERVICE_TOKEN');
    expect(message).not.toContain(rejectedToken);
  });
});
