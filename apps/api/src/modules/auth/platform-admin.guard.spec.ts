import { type ExecutionContext, UnauthorizedException } from '@nestjs/common';
import type { AppConfig } from '../../config/config.js';
import { PlatformAdminGuard } from './platform-admin.guard.js';

const TOKEN = 'a'.repeat(32);
const guard = new PlatformAdminGuard({
  PLATFORM_ADMIN_TOKEN: TOKEN,
} as AppConfig);

function contextWith(authorization?: string): ExecutionContext {
  return {
    switchToHttp: () => ({
      getRequest: () => ({ headers: { authorization } }),
    }),
  } as unknown as ExecutionContext;
}

describe('PlatformAdminGuard', () => {
  it('lets the configured token through', () => {
    expect(guard.canActivate(contextWith(`Bearer ${TOKEN}`))).toBe(true);
  });

  it.each([undefined, 'Bearer wrong', `Bearer ${TOKEN}x`, TOKEN])(
    'rejects %j',
    (header) => {
      expect(() => guard.canActivate(contextWith(header))).toThrow(
        UnauthorizedException,
      );
    },
  );
});
