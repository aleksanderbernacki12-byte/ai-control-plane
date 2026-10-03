import {
  type ExecutionContext,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { ApiKeyAuthService } from './api-key-auth.service.js';
import { ApiKeyGuard } from './api-key.guard.js';
import { RequireRole } from './require-role.decorator.js';
import type { Role } from './roles.js';
import type { AuthenticatedRequest, TenantContext } from './tenant-context.js';

@RequireRole('admin')
class StricterClass {
  @RequireRole('viewer')
  handler(): void {}
}

class Undecorated {
  handler(): void {}
}

function guardFor(tenant: TenantContext | null): ApiKeyGuard {
  const auth = {
    authenticate: () => Promise.resolve(tenant),
  } as unknown as ApiKeyAuthService;
  return new ApiKeyGuard(auth, new Reflector());
}

function tenantWith(role: Role): TenantContext {
  return { tenantId: 'tenant-1', apiKeyId: 'key-1', role };
}

function contextFor(
  target: { prototype: { handler: () => void } } & (new () => object),
  request: Partial<AuthenticatedRequest>,
): ExecutionContext {
  return {
    switchToHttp: () => ({ getRequest: () => request }),
    getHandler: () => target.prototype.handler,
    getClass: () => target,
  } as unknown as ExecutionContext;
}

function requestWith(authorization?: string): AuthenticatedRequest {
  return { headers: { authorization } } as AuthenticatedRequest;
}

describe('ApiKeyGuard', () => {
  it.each([undefined, 'garbage', 'Bearer'])(
    'rejects the Authorization header %j',
    async (header) => {
      const guard = guardFor(null);
      await expect(
        guard.canActivate(contextFor(Undecorated, requestWith(header))),
      ).rejects.toBeInstanceOf(UnauthorizedException);
    },
  );

  it('accepts a viewer key when no role is required and sets request.tenant', async () => {
    const tenant = tenantWith('viewer');
    const request = requestWith('Bearer token');
    await expect(
      guardFor(tenant).canActivate(contextFor(Undecorated, request)),
    ).resolves.toBe(true);
    expect(request.tenant).toEqual(tenant);
  });

  it('keeps a class-level admin requirement when the method asks for viewer', async () => {
    const request = requestWith('Bearer token');
    await expect(
      guardFor(tenantWith('viewer')).canActivate(
        contextFor(StricterClass, request),
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(request.tenant).toBeUndefined();
  });

  it('lets an admin key through an admin route', async () => {
    const request = requestWith('Bearer token');
    await expect(
      guardFor(tenantWith('admin')).canActivate(
        contextFor(StricterClass, request),
      ),
    ).resolves.toBe(true);
    expect(request.tenant?.role).toBe('admin');
  });
});
