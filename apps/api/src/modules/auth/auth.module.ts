import { Module } from '@nestjs/common';
import { ApiKeyAuthService } from './api-key-auth.service.js';
import { API_KEY_LOOKUP, PostgresApiKeyLookup } from './api-key-lookup.js';
import { ApiKeyGuard } from './api-key.guard.js';
import { PlatformAdminGuard } from './platform-admin.guard.js';

@Module({
  providers: [
    ApiKeyAuthService,
    { provide: API_KEY_LOOKUP, useClass: PostgresApiKeyLookup },
    ApiKeyGuard,
    PlatformAdminGuard,
  ],
  exports: [ApiKeyAuthService, ApiKeyGuard, PlatformAdminGuard],
})
export class AuthModule {}
