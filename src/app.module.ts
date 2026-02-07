import { MiddlewareConsumer, Module, type NestModule } from '@nestjs/common';

import { AddressModule } from './address/address.module';
import { CacheModule } from './cache/cache.module';
import { CensusModule } from './census/census.module';
import { AppConfigModule } from './common/config/config.module';
import { LoggerModule } from './common/logging/logger.module';
import { RequestIdMiddleware } from './common/middleware/request-id.middleware';
import { ObservabilityModule } from './common/observability/observability.module';
import { HealthController } from './health/health.controller';
import { HealthService } from './health/health.service';
import { RateLimitModule } from './rate-limit/rate-limit.module';
import { UspsModule } from './usps/usps.module';

@Module({
  imports: [
    AppConfigModule,
    LoggerModule,
    ObservabilityModule,
    CacheModule,
    RateLimitModule,
    UspsModule,
    CensusModule,
    AddressModule,
  ],
  controllers: [HealthController],
  providers: [HealthService],
})
export class AppModule implements NestModule {
  public configure(consumer: MiddlewareConsumer): void {
    consumer.apply(RequestIdMiddleware).forRoutes('*');
  }
}
