import { Inject, Injectable } from '@nestjs/common';
import { APP_CONFIG, type AppConfig } from '../../../config/config.js';
import type { HealthCheck } from '../health-check.js';

const AI_PLANE_TIMEOUT_MS = 2000;

@Injectable()
export class AiPlaneCheck implements HealthCheck {
  readonly name = 'aiPlane';

  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  async isUp(): Promise<boolean> {
    const response = await fetch(
      new URL('/internal/health', this.config.AI_SERVICE_URL),
      {
        headers: {
          Authorization: `Bearer ${this.config.INTERNAL_SERVICE_TOKEN}`,
        },
        signal: AbortSignal.timeout(AI_PLANE_TIMEOUT_MS),
      },
    );
    return response.ok;
  }
}
