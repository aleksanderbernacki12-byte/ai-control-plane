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
import { ROLES, type Role, roleAtLeast } from './roles.js';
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
    // A method can only tighten a class's requirement, never lower it.
    const declared = this.reflector
      .getAll<(Role | undefined)[]>(REQUIRED_ROLE, [
        context.getHandler(),
        context.getClass(),
      ])
      .filter((role): role is Role => role !== undefined);
    const required = declared.reduce<Role>(
      (strictest, role) =>
        ROLES.indexOf(role) > ROLES.indexOf(strictest) ? role : strictest,
      'viewer',
    );
    if (!roleAtLeast(tenant.role, required)) {
      throw new ForbiddenException(`requires role ${required}`);
    }
    request.tenant = tenant;
    return true;
  }
}
