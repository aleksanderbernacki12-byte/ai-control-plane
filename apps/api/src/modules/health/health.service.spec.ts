import type { HealthCheck } from './health-check.js';
import { HealthService } from './health.service.js';

const check = (name: string, outcome: boolean | Error): HealthCheck => ({
  name,
  isUp: () =>
    outcome instanceof Error
      ? Promise.reject(outcome)
      : Promise.resolve(outcome),
});

describe('HealthService', () => {
  it('is ok when every check is up', async () => {
    const report = await new HealthService([
      check('database', true),
      check('redis', true),
    ]).report();
    expect(report).toEqual({
      status: 'ok',
      checks: { database: 'up', redis: 'up' },
    });
  });

  it('is degraded when one check is down', async () => {
    const report = await new HealthService([
      check('database', true),
      check('redis', false),
    ]).report();
    expect(report).toEqual({
      status: 'degraded',
      checks: { database: 'up', redis: 'down' },
    });
  });

  it('treats a check that throws as down', async () => {
    const report = await new HealthService([
      check('aiPlane', new Error('connection refused')),
    ]).report();
    expect(report).toEqual({ status: 'degraded', checks: { aiPlane: 'down' } });
  });
});
