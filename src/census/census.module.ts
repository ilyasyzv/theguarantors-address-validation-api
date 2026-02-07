import { Module } from '@nestjs/common';

import { CensusClient } from './census.client';
import { CENSUS_CLIENT } from './census.types';

@Module({
  providers: [
    CensusClient,
    {
      provide: CENSUS_CLIENT,
      useExisting: CensusClient,
    },
  ],
  exports: [CENSUS_CLIENT, CensusClient],
})
export class CensusModule {}
