import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import {
  HEALTH_CHECKS,
  type HealthCheck,
} from '../src/modules/health/health-check.js';

const states: Record<string, boolean> = {
  database: true,
  redis: true,
  aiPlane: true,
};
const fakeChecks: HealthCheck[] = Object.keys(states).map((name) => ({
  name,
  isUp: () => Promise.resolve(states[name] ?? false),
}));

describe('GET /health (e2e)', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    // Real config parsing; the clients connect lazily, and the fake checks never touch them.
    vi.stubEnv(
      'DATABASE_URL',
      'postgres://api_app:unused@127.0.0.1:1/control_plane',
    );
    vi.stubEnv('REDIS_URL', 'redis://127.0.0.1:1');
    vi.stubEnv('AI_SERVICE_URL', 'http://127.0.0.1:1');
    vi.stubEnv('INTERNAL_SERVICE_TOKEN', 'x'.repeat(32));
    vi.stubEnv('API_KEY_PEPPER', 'p'.repeat(32));
    vi.stubEnv('PLATFORM_ADMIN_TOKEN', 'a'.repeat(32));
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(HEALTH_CHECKS)
      .useValue(fakeChecks)
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app.close();
    vi.unstubAllEnvs();
  });

  beforeEach(() => {
    states.database = true;
    states.redis = true;
    states.aiPlane = true;
  });

  it('returns 200 when every dependency is up', () => {
    return request(app.getHttpServer())
      .get('/health')
      .expect(200)
      .expect({
        status: 'ok',
        checks: { database: 'up', redis: 'up', aiPlane: 'up' },
      });
  });

  it('returns 503 when a dependency is down', () => {
    states.redis = false;
    return request(app.getHttpServer())
      .get('/health')
      .expect(503)
      .expect({
        status: 'degraded',
        checks: { database: 'up', redis: 'down', aiPlane: 'up' },
      });
  });

  it('answers /livez with 200 even when a dependency is down', () => {
    states.redis = false;
    return request(app.getHttpServer())
      .get('/livez')
      .expect(200)
      .expect({ status: 'ok' });
  });
});
