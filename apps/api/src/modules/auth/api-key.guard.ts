import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ApiKeyAuthService } from './api-key-auth.service.js';
import { bearerToken } from './bearer.js';
import { REQUIRED_ROLE } from './require-role.decorator.js';
import { type Role, roleAtLeast } from './roles.js';
import type { AuthenticatedRequest } from './tenant-context.js';

@Injectable()
export class ApiKeyGuard implements CanActivate {
  constructor(
    private readonly auth: ApiKeyAuthService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const token = bearerToken(request.headers.authorization);
    const tenant = token ? await this.auth.authenticate(token) : null;
    if (!tenant) {
      throw new UnauthorizedException('invalid API key');
    }
    const required =
      this.reflector.getAllAndOverride<Role | undefined>(REQUIRED_ROLE, [
        context.getHandler(),
        context.getClass(),
      ]) ?? 'viewer';
    if (!roleAtLeast(tenant.role, required)) {
      throw new ForbiddenException(`requires role ${required}`);
    }
    request.tenant = tenant;
    return true;
  }
}
