import { Body, Controller, Post, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import type { IssuedApiKey } from '../api-keys/api-keys.service.js';
import { PlatformAdminGuard } from '../auth/platform-admin.guard.js';
import { type TenantSummary, TenantsService } from './tenants.service.js';

const createTenantSchema = z.strictObject({
  name: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .refine((value) => !value.includes('\u0000'), 'must not contain NUL'),
  slug: z
    .string()
    .max(63)
    .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/),
});

type CreateTenantBody = z.infer<typeof createTenantSchema>;

@Controller('platform/tenants')
@UseGuards(PlatformAdminGuard)
export class PlatformTenantsController {
  constructor(private readonly tenants: TenantsService) {}

  @Post()
  create(
    @Body({ schema: createTenantSchema }) body: CreateTenantBody,
  ): Promise<{ tenant: TenantSummary; apiKey: IssuedApiKey }> {
    return this.tenants.createWithOwnerKey(body.name, body.slug);
  }
}
