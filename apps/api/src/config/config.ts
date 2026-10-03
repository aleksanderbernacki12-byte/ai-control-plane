import { z } from 'zod';

const configSchema = z.object({
  PORT: z.coerce.number().int().positive().max(65535).default(3000),
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  REDIS_URL: z.url({ protocol: /^rediss?$/ }),
  AI_SERVICE_URL: z.url({ protocol: /^https?$/ }),
  INTERNAL_SERVICE_TOKEN: z.string().min(32),
  API_KEY_PEPPER: z.string().min(32),
  PLATFORM_ADMIN_TOKEN: z.string().min(32),
});

export type AppConfig = z.infer<typeof configSchema>;

export const APP_CONFIG = Symbol('APP_CONFIG');

export function loadConfig(
  environment: Record<string, string | undefined>,
): AppConfig {
  return configSchema.parse(environment);
}
