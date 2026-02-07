import { Inject, Module, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';

import { REDIS_CLIENT } from './cache.constants';
import { CacheService } from './cache.service';
import { IdempotencyService } from './idempotency.service';
import { LockService } from './lock.service';

@Module({
  providers: [
    {
      provide: REDIS_CLIENT,
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => {
        const redisUrl = configService.getOrThrow<string>('REDIS_URL');
        return new Redis(redisUrl, {
          // Eager connect avoids "Stream isn't writeable" when first command is issued.
          lazyConnect: false,
          maxRetriesPerRequest: 1,
          enableOfflineQueue: false,
        });
      },
    },
    CacheService,
    IdempotencyService,
    LockService,
  ],
  exports: [REDIS_CLIENT, CacheService, IdempotencyService, LockService],
})
export class CacheModule implements OnModuleDestroy {
  public constructor(@Inject(REDIS_CLIENT) private readonly redis: Redis) {}

  public async onModuleDestroy(): Promise<void> {
    await this.redis.quit();
  }
}
