import { Module } from '@nestjs/common';
import { AiPlaneCheck } from './checks/ai-plane.check.js';
import { DatabaseCheck } from './checks/database.check.js';
import { RedisCheck } from './checks/redis.check.js';
import { HEALTH_CHECKS, type HealthCheck } from './health-check.js';
import { HealthController } from './health.controller.js';
import { HealthService } from './health.service.js';

@Module({
  controllers: [HealthController],
  providers: [
    HealthService,
    DatabaseCheck,
    RedisCheck,
    AiPlaneCheck,
    {
      provide: HEALTH_CHECKS,
      inject: [DatabaseCheck, RedisCheck, AiPlaneCheck],
      useFactory: (...checks: HealthCheck[]) => checks,
    },
  ],
})
export class HealthModule {}
