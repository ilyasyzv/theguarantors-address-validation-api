import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { CacheService } from '../cache/cache.service';

export interface HealthResponse {
  status: 'ok' | 'degraded';
  uptimeSeconds: number;
  version: string;
  redis: 'up' | 'down';
}

@Injectable()
export class HealthService {
  public constructor(
    private readonly cacheService: CacheService,
    private readonly configService: ConfigService,
  ) {}

  public async getHealth(): Promise<HealthResponse> {
    const redisAvailable = await this.cacheService.ping();

    return {
      status: redisAvailable ? 'ok' : 'degraded',
      uptimeSeconds: Math.floor(process.uptime()),
      version: this.configService.get<string>('APP_VERSION', '1.0.0'),
      redis: redisAvailable ? 'up' : 'down',
    };
  }
}
