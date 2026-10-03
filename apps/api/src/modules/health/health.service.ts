import { Inject, Injectable } from '@nestjs/common';
import { HEALTH_CHECKS, type HealthCheck } from './health-check.js';

export type CheckState = 'up' | 'down';

export interface HealthReport {
  status: 'ok' | 'degraded';
  checks: Record<string, CheckState>;
}

@Injectable()
export class HealthService {
  constructor(
    @Inject(HEALTH_CHECKS) private readonly healthChecks: HealthCheck[],
  ) {}

  async report(): Promise<HealthReport> {
    const results = await Promise.all(
      this.healthChecks.map(async (check): Promise<[string, CheckState]> => {
        const up = await check.isUp().catch(() => false);
        return [check.name, up ? 'up' : 'down'];
      }),
    );
    const healthy = results.every(([, state]) => state === 'up');
    return {
      status: healthy ? 'ok' : 'degraded',
      checks: Object.fromEntries(results),
    };
  }
}
