import { SetMetadata } from '@nestjs/common';
import type { Role } from './roles.js';

export const REQUIRED_ROLE = 'requiredRole';

export const RequireRole = (role: Role) => SetMetadata(REQUIRED_ROLE, role);
