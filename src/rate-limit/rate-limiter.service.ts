import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type Redis from 'ioredis';
import { PinoLogger } from 'nestjs-pino';
import { RateLimiterRedis } from 'rate-limiter-flexible';

import { REDIS_CLIENT } from '../cache/cache.constants';
import { AppException } from '../common/errors/app.exception';

export interface RateLimitHeaders {
  'X-RateLimit-Limit': string;
  'X-RateLimit-Remaining': string;
  'X-RateLimit-Reset': string;
}

interface LimiterConfig {
  points: number;
  durationSeconds: number;
  keyPrefix: string;
}

interface ConsumeSuccess {
  remainingPoints: number;
  msBeforeNext: number;
}

interface RateLimiterRejection {
  remainingPoints?: number;
  msBeforeNext?: number;
}

@Injectable()
export class RateLimiterService {
  private readonly apiIpConfig: LimiterConfig;
  private readonly apiClientConfig: LimiterConfig;
  private readonly uspsGlobalConfig: LimiterConfig;
  private readonly uspsIpConfig: LimiterConfig;
  private readonly censusGlobalConfig: LimiterConfig;
  private readonly censusIpConfig: LimiterConfig;

  private readonly apiIpLimiter: RateLimiterRedis;
  private readonly apiClientLimiter: RateLimiterRedis;
  private readonly uspsGlobalLimiter: RateLimiterRedis;
  private readonly uspsIpLimiter: RateLimiterRedis;
  private readonly censusGlobalLimiter: RateLimiterRedis;
  private readonly censusIpLimiter: RateLimiterRedis;

  public constructor(
    @Inject(REDIS_CLIENT) redis: Redis,
    configService: ConfigService,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(RateLimiterService.name);

    this.apiIpConfig = {
      points: configService.get<number>('RATE_LIMIT_API_IP_POINTS', 60),
      durationSeconds: configService.get<number>('RATE_LIMIT_API_IP_DURATION_SECONDS', 60),
      keyPrefix: 'rl:api:ip',
    };
    this.apiClientConfig = {
      points: configService.get<number>('RATE_LIMIT_API_CLIENT_POINTS', 120),
      durationSeconds: configService.get<number>('RATE_LIMIT_API_CLIENT_DURATION_SECONDS', 60),
      keyPrefix: 'rl:api:client',
    };
    this.uspsGlobalConfig = {
      points: configService.get<number>('RATE_LIMIT_USPS_GLOBAL_POINTS', 10),
      durationSeconds: configService.get<number>('RATE_LIMIT_USPS_GLOBAL_DURATION_SECONDS', 1),
      keyPrefix: 'rl:usps:global',
    };
    this.uspsIpConfig = {
      points: configService.get<number>('RATE_LIMIT_USPS_IP_POINTS', 30),
      durationSeconds: configService.get<number>('RATE_LIMIT_USPS_IP_DURATION_SECONDS', 60),
      keyPrefix: 'rl:usps:ip',
    };
    this.censusGlobalConfig = {
      points: configService.get<number>('RATE_LIMIT_CENSUS_GLOBAL_POINTS', 20),
      durationSeconds: configService.get<number>('RATE_LIMIT_CENSUS_GLOBAL_DURATION_SECONDS', 1),
      keyPrefix: 'rl:census:global',
    };
    this.censusIpConfig = {
      points: configService.get<number>('RATE_LIMIT_CENSUS_IP_POINTS', 60),
      durationSeconds: configService.get<number>('RATE_LIMIT_CENSUS_IP_DURATION_SECONDS', 60),
      keyPrefix: 'rl:census:ip',
    };

    this.apiIpLimiter = this.createLimiter(redis, this.apiIpConfig);
    this.apiClientLimiter = this.createLimiter(redis, this.apiClientConfig);
    this.uspsGlobalLimiter = this.createLimiter(redis, this.uspsGlobalConfig);
    this.uspsIpLimiter = this.createLimiter(redis, this.uspsIpConfig);
    this.censusGlobalLimiter = this.createLimiter(redis, this.censusGlobalConfig);
    this.censusIpLimiter = this.createLimiter(redis, this.censusIpConfig);
  }

  public async consumeApiLimiters(ip: string, clientId?: string): Promise<RateLimitHeaders> {
    const ipResult = await this.consumeOrThrow(
      this.apiIpLimiter,
      ip,
      this.apiIpConfig,
      'API per-IP rate limit exceeded',
      'api-ip',
    );

    let selectedHeaders = this.toHeaders(ipResult, this.apiIpConfig);

    if (clientId) {
      const clientResult = await this.consumeOrThrow(
        this.apiClientLimiter,
        clientId,
        this.apiClientConfig,
        'API client rate limit exceeded',
        'api-client',
      );

      if (clientResult.remainingPoints < ipResult.remainingPoints) {
        selectedHeaders = this.toHeaders(clientResult, this.apiClientConfig);
      }
    }

    return selectedHeaders;
  }

  public async consumeUpstreamLimiters(ip: string, provider: 'usps' | 'census'): Promise<void> {
    const isCensus = provider === 'census';
    const providerLabel = isCensus ? 'Census' : 'USPS';
    const scopePrefix = isCensus ? 'census' : 'usps';
    const globalLimiter = isCensus ? this.censusGlobalLimiter : this.uspsGlobalLimiter;
    const ipLimiter = isCensus ? this.censusIpLimiter : this.uspsIpLimiter;
    const globalConfig = isCensus ? this.censusGlobalConfig : this.uspsGlobalConfig;
    const ipConfig = isCensus ? this.censusIpConfig : this.uspsIpConfig;

    await this.consumeOrThrow(
      globalLimiter,
      'global',
      globalConfig,
      `${providerLabel} global rate limit exceeded`,
      `${scopePrefix}-global`,
    );

    await this.consumeOrThrow(
      ipLimiter,
      ip,
      ipConfig,
      `${providerLabel} per-IP rate limit exceeded`,
      `${scopePrefix}-ip`,
    );
  }

  public async consumeUspsLimiters(ip: string): Promise<void> {
    await this.consumeUpstreamLimiters(ip, 'usps');
  }

  private createLimiter(redis: Redis, config: LimiterConfig): RateLimiterRedis {
    return new RateLimiterRedis({
      storeClient: redis,
      keyPrefix: config.keyPrefix,
      points: config.points,
      duration: config.durationSeconds,
      insuranceLimiter: undefined,
    });
  }

  private async consumeOrThrow(
    limiter: RateLimiterRedis,
    key: string,
    config: LimiterConfig,
    message: string,
    scope: string,
  ): Promise<ConsumeSuccess> {
    try {
      const result = await limiter.consume(key);
      return {
        remainingPoints: result.remainingPoints,
        msBeforeNext: result.msBeforeNext,
      };
    } catch (error) {
      if (this.isRateLimiterRejection(error)) {
        const retryAfterSeconds = Math.max(1, Math.ceil((error.msBeforeNext ?? 1000) / 1000));
        const headers = {
          ...this.toHeaders(
            {
              remainingPoints: Math.max(0, error.remainingPoints ?? 0),
              msBeforeNext: error.msBeforeNext ?? config.durationSeconds * 1000,
            },
            config,
          ),
          'Retry-After': String(retryAfterSeconds),
        };

        this.logger.warn({ key, scope, retryAfterSeconds }, 'Rate limit exceeded');

        throw new AppException(
          HttpStatus.TOO_MANY_REQUESTS,
          'RATE_LIMITED',
          message,
          { scope },
          headers,
        );
      }

      this.logger.error({ err: error, key, scope }, 'Rate limiter dependency unavailable');
      throw new AppException(
        HttpStatus.SERVICE_UNAVAILABLE,
        'DEPENDENCY_UNAVAILABLE',
        'Redis dependency unavailable',
      );
    }
  }

  private toHeaders(result: ConsumeSuccess, config: LimiterConfig): RateLimitHeaders {
    const nowSeconds = Math.floor(Date.now() / 1000);
    const resetSeconds = nowSeconds + Math.max(1, Math.ceil(result.msBeforeNext / 1000));

    return {
      'X-RateLimit-Limit': String(config.points),
      'X-RateLimit-Remaining': String(Math.max(0, result.remainingPoints)),
      'X-RateLimit-Reset': String(resetSeconds),
    };
  }

  private isRateLimiterRejection(error: unknown): error is RateLimiterRejection {
    if (!error || typeof error !== 'object') {
      return false;
    }

    return 'msBeforeNext' in error;
  }
}
