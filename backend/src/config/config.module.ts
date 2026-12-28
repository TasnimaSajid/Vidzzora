import { Global, Module } from '@nestjs/common';
import { RateLimiter } from '../common/guards/rate-limiter';
import { APP_CONFIG, loadConfig } from './configuration';

@Global()
@Module({
  providers: [{ provide: APP_CONFIG, useFactory: () => loadConfig() }, RateLimiter],
  exports: [APP_CONFIG, RateLimiter],
})
export class AppConfigModule {}
