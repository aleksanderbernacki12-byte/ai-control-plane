import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { AdminApiKeysController } from './admin-api-keys.controller.js';
import { ApiKeysService } from './api-keys.service.js';

@Module({
  imports: [AuthModule],
  controllers: [AdminApiKeysController],
  providers: [ApiKeysService],
  exports: [ApiKeysService],
})
export class ApiKeysModule {}
