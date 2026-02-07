import { Module } from '@nestjs/common';

import { CacheModule } from '../cache/cache.module';
import { CensusModule } from '../census/census.module';
import { ObservabilityModule } from '../common/observability/observability.module';
import { RateLimitModule } from '../rate-limit/rate-limit.module';
import { UspsModule } from '../usps/usps.module';

import { AddressController } from './address.controller';
import { AddressMetricsInterceptor } from './interceptors/address-metrics.interceptor';
import { AddressService } from './services/address.service';
import { NormalizationService } from './services/normalization.service';
import { ParsingService } from './services/parsing.service';
import { StatusDerivationService } from './services/status-derivation.service';

@Module({
  imports: [CacheModule, RateLimitModule, UspsModule, CensusModule, ObservabilityModule],
  controllers: [AddressController],
  providers: [
    AddressService,
    AddressMetricsInterceptor,
    NormalizationService,
    ParsingService,
    StatusDerivationService,
  ],
  exports: [AddressService],
})
export class AddressModule {}
