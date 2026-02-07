import { Module } from '@nestjs/common';

import { CacheModule } from '../cache/cache.module';

import { UspsClient } from './usps.client';
import { USPS_CLIENT } from './usps.types';

@Module({
  imports: [CacheModule],
  providers: [
    UspsClient,
    {
      provide: USPS_CLIENT,
      useExisting: UspsClient,
    },
  ],
  exports: [USPS_CLIENT, UspsClient],
})
export class UspsModule {}
