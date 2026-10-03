import { Controller, Get, UseGuards } from '@nestjs/common';
import { ApiKeyGuard } from '../auth/api-key.guard.js';
import { CurrentTenant } from '../auth/current-tenant.decorator.js';
import type { Role } from '../auth/roles.js';
import type { TenantContext } from '../auth/tenant-context.js';
import { type TenantSummary, TenantsService } from './tenants.service.js';

@Controller('v1/me')
@UseGuards(ApiKeyGuard)
export class MeController {
  constructor(private readonly tenants: TenantsService) {}

  @Get()
  async me(
    @CurrentTenant() tenant: TenantContext,
  ): Promise<{ tenant: TenantSummary; apiKey: { id: string; role: Role } }> {
    return {
      tenant: await this.tenants.get(tenant.tenantId),
      apiKey: { id: tenant.apiKeyId, role: tenant.role },
    };
  }
}
