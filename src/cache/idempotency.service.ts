import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { idempotencyKey as createIdempotencyKey } from './cache.keys';
import { CacheService } from './cache.service';

export interface IdempotencyEnvelope<T> {
  schemaVersion: 'v1';
  response: T;
}

@Injectable()
export class IdempotencyService {
  private readonly ttlSeconds: number;

  public constructor(
    private readonly cacheService: CacheService,
    configService: ConfigService,
  ) {
    this.ttlSeconds = configService.get<number>('IDEMPOTENCY_TTL_SECONDS', 600);
  }

  public buildKey(clientIdOrIp: string, idemKey: string): string {
    return createIdempotencyKey(clientIdOrIp, idemKey);
  }

  public async getReplay<T>(key: string): Promise<{ data: T; ttlSeconds: number } | null> {
    const envelope = await this.cacheService.getJson<IdempotencyEnvelope<T>>(key);
    if (!envelope) {
      return null;
    }

    const ttlSeconds = await this.cacheService.ttl(key);
    return {
      data: envelope.response,
      ttlSeconds,
    };
  }

  public async store<T>(key: string, response: T): Promise<void> {
    const envelope: IdempotencyEnvelope<T> = {
      schemaVersion: 'v1',
      response,
    };
    await this.cacheService.setJson(key, envelope, this.ttlSeconds);
  }
}
