import Redis from 'ioredis-mock';

import { AppException } from '../common/errors/app.exception';

import { RateLimiterService } from './rate-limiter.service';

const createConfigService = (overrides: Record<string, number> = {}) => ({
  get: (key: string, fallback: number) => {
    const defaults: Record<string, number> = {
      RATE_LIMIT_API_IP_POINTS: 2,
      RATE_LIMIT_API_IP_DURATION_SECONDS: 60,
      RATE_LIMIT_API_CLIENT_POINTS: 2,
      RATE_LIMIT_API_CLIENT_DURATION_SECONDS: 60,
      RATE_LIMIT_USPS_GLOBAL_POINTS: 1,
      RATE_LIMIT_USPS_GLOBAL_DURATION_SECONDS: 60,
      RATE_LIMIT_USPS_IP_POINTS: 1,
      RATE_LIMIT_USPS_IP_DURATION_SECONDS: 60,
      RATE_LIMIT_CENSUS_GLOBAL_POINTS: 2,
      RATE_LIMIT_CENSUS_GLOBAL_DURATION_SECONDS: 60,
      RATE_LIMIT_CENSUS_IP_POINTS: 2,
      RATE_LIMIT_CENSUS_IP_DURATION_SECONDS: 60,
    };

    return overrides[key] ?? defaults[key] ?? fallback;
  },
});

describe('RateLimiterService', () => {
  const logger = {
    setContext: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('returns headers for successful API limiter consumption', async () => {
    const redis = new Redis();
    const service = new RateLimiterService(redis as never, createConfigService() as never, logger as never);

    const headers = await service.consumeApiLimiters('1.2.3.4', 'client-1');

    expect(headers['X-RateLimit-Limit']).toBe('2');
    expect(Number(headers['X-RateLimit-Remaining'])).toBeGreaterThanOrEqual(0);
    expect(Number(headers['X-RateLimit-Reset'])).toBeGreaterThan(0);

    await redis.quit();
  });

  it('throws RATE_LIMITED and returns retry headers when limit exceeded', async () => {
    const redis = new Redis();
    const service = new RateLimiterService(
      redis as never,
      createConfigService({ RATE_LIMIT_API_IP_POINTS: 1 }) as never,
      logger as never,
    );

    await service.consumeApiLimiters('5.5.5.5');

    await expect(service.consumeApiLimiters('5.5.5.5')).rejects.toBeInstanceOf(AppException);
    await expect(service.consumeApiLimiters('5.5.5.5')).rejects.toMatchObject({
      errorCode: 'RATE_LIMITED',
    });

    await redis.quit();
  });

  it('applies upstream global and ip limiter', async () => {
    const redis = new Redis();
    const service = new RateLimiterService(redis as never, createConfigService() as never, logger as never);

    await service.consumeUspsLimiters('9.9.9.9');
    await expect(service.consumeUspsLimiters('9.9.9.9')).rejects.toMatchObject({
      errorCode: 'RATE_LIMITED',
    });

    await redis.quit();
  });

  it('supports census upstream limiter scoping', async () => {
    const redis = new Redis();
    const service = new RateLimiterService(redis as never, createConfigService() as never, logger as never);

    (service as unknown as { censusGlobalLimiter: { consume: jest.Mock } }).censusGlobalLimiter = {
      consume: jest.fn().mockRejectedValue({ msBeforeNext: 500, remainingPoints: 0 }),
    };

    await expect(service.consumeUpstreamLimiters('8.8.8.8', 'census')).rejects.toMatchObject({
      errorCode: 'RATE_LIMITED',
    });

    await redis.quit();
  });

  it('uses client-id headers when client limiter is stricter', async () => {
    const redis = new Redis();
    const service = new RateLimiterService(
      redis as never,
      createConfigService({
        RATE_LIMIT_API_IP_POINTS: 10,
        RATE_LIMIT_API_CLIENT_POINTS: 5,
      }) as never,
      logger as never,
    );

    (service as unknown as { apiIpLimiter: { consume: jest.Mock } }).apiIpLimiter = {
      consume: jest.fn().mockResolvedValue({ remainingPoints: 9, msBeforeNext: 1000 }),
    };
    (service as unknown as { apiClientLimiter: { consume: jest.Mock } }).apiClientLimiter = {
      consume: jest.fn().mockResolvedValue({ remainingPoints: 1, msBeforeNext: 1000 }),
    };

    const headers = await service.consumeApiLimiters('1.1.1.1', 'client-1');

    expect(headers['X-RateLimit-Limit']).toBe('5');
    expect(headers['X-RateLimit-Remaining']).toBe('1');

    await redis.quit();
  });

  it('falls back to default retry metadata when limiter rejection payload is sparse', async () => {
    const redis = new Redis();
    const service = new RateLimiterService(
      redis as never,
      createConfigService({
        RATE_LIMIT_API_IP_POINTS: 10,
        RATE_LIMIT_API_IP_DURATION_SECONDS: 3,
      }) as never,
      logger as never,
    );

    (service as unknown as { apiIpLimiter: { consume: jest.Mock } }).apiIpLimiter = {
      consume: jest
        .fn()
        .mockRejectedValue({ msBeforeNext: undefined, remainingPoints: undefined }),
    };

    await expect(service.consumeApiLimiters('2.2.2.2')).rejects.toMatchObject({
      errorCode: 'RATE_LIMITED',
      headers: {
        'Retry-After': '1',
        'X-RateLimit-Limit': '10',
        'X-RateLimit-Remaining': '0',
      },
    });

    await redis.quit();
  });

  it('maps non-object limiter errors to dependency unavailable', async () => {
    const redis = new Redis();
    const service = new RateLimiterService(redis as never, createConfigService() as never, logger as never);

    (service as unknown as { apiIpLimiter: { consume: jest.Mock } }).apiIpLimiter = {
      consume: jest.fn().mockRejectedValue('redis-down'),
    };

    await expect(service.consumeApiLimiters('3.3.3.3')).rejects.toMatchObject({
      errorCode: 'DEPENDENCY_UNAVAILABLE',
    });

    await redis.quit();
  });
});
