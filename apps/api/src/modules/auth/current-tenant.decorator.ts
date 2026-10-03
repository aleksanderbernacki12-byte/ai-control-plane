import { type ExecutionContext, createParamDecorator } from '@nestjs/common';
import type { AuthenticatedRequest, TenantContext } from './tenant-context.js';

export const CurrentTenant = createParamDecorator(
  (_data: unknown, context: ExecutionContext): TenantContext => {
    const tenant = context
      .switchToHttp()
      .getRequest<AuthenticatedRequest>().tenant;
    if (!tenant) {
      throw new Error('CurrentTenant used on a route without ApiKeyGuard');
    }
    return tenant;
  },
);
