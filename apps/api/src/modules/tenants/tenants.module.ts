import { Module } from '@nestjs/common';
import { ApiKeysModule } from '../api-keys/api-keys.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { MeController } from './me.controller.js';
import { PlatformTenantsController } from './platform-tenants.controller.js';
import { TenantsService } from './tenants.service.js';

@Module({
  imports: [AuthModule, ApiKeysModule],
  controllers: [PlatformTenantsController, MeController],
  providers: [TenantsService],
})
export class TenantsModule {}
