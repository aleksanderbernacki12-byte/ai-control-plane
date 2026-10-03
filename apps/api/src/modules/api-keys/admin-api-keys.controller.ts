import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { z } from 'zod';
import { ApiKeyGuard } from '../auth/api-key.guard.js';
import { CurrentTenant } from '../auth/current-tenant.decorator.js';
import { RequireRole } from '../auth/require-role.decorator.js';
import { ROLES } from '../auth/roles.js';
import type { TenantContext } from '../auth/tenant-context.js';
import {
  type ApiKeySummary,
  ApiKeysService,
  type IssuedApiKey,
} from './api-keys.service.js';

const createApiKeySchema = z.strictObject({
  name: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .refine((value) => !value.includes('\u0000'), 'must not contain NUL'),
  role: z.enum(ROLES),
});

type CreateApiKeyBody = z.infer<typeof createApiKeySchema>;

@Controller('v1/admin/api-keys')
@UseGuards(ApiKeyGuard)
@RequireRole('admin')
export class AdminApiKeysController {
  constructor(private readonly apiKeys: ApiKeysService) {}

  @Post()
  create(
    @CurrentTenant() tenant: TenantContext,
    @Body({ schema: createApiKeySchema }) body: CreateApiKeyBody,
  ): Promise<IssuedApiKey> {
    return this.apiKeys.create(tenant, body.name, body.role);
  }

  @Get()
  async list(
    @CurrentTenant() tenant: TenantContext,
  ): Promise<{ items: ApiKeySummary[] }> {
    return { items: await this.apiKeys.list(tenant) };
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  revoke(
    @CurrentTenant() tenant: TenantContext,
    @Param('id', { schema: z.uuid() }) apiKeyId: string,
  ): Promise<void> {
    return this.apiKeys.revoke(tenant, apiKeyId);
  }
}
