import type { AppConfig } from '../../../config/config.js';
import { createRedisClient } from '../../../redis/redis.module.js';
import { RedisCheck } from './redis.check.js';

describe('RedisCheck', () => {
  it('fails within 2500 ms when Redis is unreachable', async () => {
    const client = createRedisClient({
      REDIS_URL: 'redis://127.0.0.1:1',
    } as AppConfig);
    const startedAt = performance.now();
    const outcome = await new RedisCheck(client).isUp().catch(() => false);
    const elapsedMs = performance.now() - startedAt;
    client.disconnect();
    expect(outcome).toBe(false);
    expect(elapsedMs).toBeLessThan(2500);
  });
});
