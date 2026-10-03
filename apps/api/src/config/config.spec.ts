import { loadConfig } from './config.js';

const valid = {
  DATABASE_URL: 'postgres://api_app:secret@postgres:5432/control_plane',
  REDIS_URL: 'redis://redis:6379',
  AI_SERVICE_URL: 'http://ai-service:8000',
  INTERNAL_SERVICE_TOKEN: 'x'.repeat(32),
};

describe('loadConfig', () => {
  it('defaults the port to 3000', () => {
    expect(loadConfig(valid).PORT).toBe(3000);
  });

  it('reads the port from the environment', () => {
    expect(loadConfig({ ...valid, PORT: '4100' }).PORT).toBe(4100);
  });

  it('rejects a short internal service token', () => {
    expect(() => loadConfig({ ...valid, INTERNAL_SERVICE_TOKEN: 'short' })).toThrow();
  });

  it('rejects a missing database url', () => {
    const { DATABASE_URL: _omitted, ...withoutDatabase } = valid;
    expect(() => loadConfig(withoutDatabase)).toThrow();
  });
});
