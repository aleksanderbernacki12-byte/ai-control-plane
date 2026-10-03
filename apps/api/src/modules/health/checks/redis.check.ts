import { Inject, Injectable } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { REDIS } from '../../../redis/redis.module.js';
import type { HealthCheck } from '../health-check.js';

@Injectable()
export class RedisCheck implements HealthCheck {
  readonly name = 'redis';

  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  async isUp(): Promise<boolean> {
    return (await this.redis.ping()) === 'PONG';
  }
}
