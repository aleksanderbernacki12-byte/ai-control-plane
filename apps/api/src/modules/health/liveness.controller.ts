import { Controller, Get } from '@nestjs/common';

@Controller('livez')
export class LivenessController {
  @Get()
  liveness(): { status: 'ok' } {
    return { status: 'ok' };
  }
}
