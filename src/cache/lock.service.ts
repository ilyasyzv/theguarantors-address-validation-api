import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PinoLogger } from 'nestjs-pino';

import { CacheService } from './cache.service';

@Injectable()
export class LockService {
  private readonly lockTtlSeconds: number;
  private readonly pollIntervalMs: number;
  private readonly pollTimeoutMs: number;

  public constructor(
    private readonly cacheService: CacheService,
    configService: ConfigService,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(LockService.name);
    this.lockTtlSeconds = configService.get<number>('LOCK_TTL_SECONDS', 5);
    this.pollIntervalMs = configService.get<number>('LOCK_POLL_INTERVAL_MS', 250);
    this.pollTimeoutMs = configService.get<number>('LOCK_POLL_TIMEOUT_MS', 2000);
  }

  public async acquire(lockKey: string): Promise<boolean> {
    const acquired = await this.cacheService.setNx(lockKey, '1', this.lockTtlSeconds);
    if (acquired) {
      this.logger.debug({ lockKey }, 'Stampede lock acquired');
    } else {
      this.logger.warn({ lockKey }, 'Stampede lock busy');
    }
    return acquired;
  }

  public async release(lockKey: string): Promise<void> {
    try {
      await this.cacheService.delete(lockKey);
    } catch (error) {
      this.logger.warn({ lockKey, err: error }, 'Failed to release lock');
    }
  }

  public async waitForCacheValue<T>(cacheKey: string): Promise<T | null> {
    const startedAt = Date.now();

    while (Date.now() - startedAt < this.pollTimeoutMs) {
      const cached = await this.cacheService.getJson<T>(cacheKey);
      if (cached) {
        return cached;
      }

      await this.delay(this.pollIntervalMs);
    }

    return null;
  }

  private async delay(ms: number): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, ms));
  }
}
