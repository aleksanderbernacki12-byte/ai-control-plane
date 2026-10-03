import type { Request } from 'express';
import type { Role } from './roles.js';

export interface TenantContext {
  tenantId: string;
  apiKeyId: string;
  role: Role;
}

export type AuthenticatedRequest = Request & { tenant?: TenantContext };
