import { ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import type Redis from 'ioredis';
import RedisMock from 'ioredis-mock';
import nock from 'nock';
import request from 'supertest';

import type { AddressService } from '../src/address/services/address.service';
import { REDIS_CLIENT } from '../src/cache/cache.constants';
import type { CacheService } from '../src/cache/cache.service';
import type { LockService } from '../src/cache/lock.service';
import type { ErrorCode } from '../src/common/errors/error.dto';
import type { RateLimiterService } from '../src/rate-limit/rate-limiter.service';

const USPS_BASE_URL = 'https://usps.int.test';
const CENSUS_BASE_URL = 'https://census.int.test';

const BASE_ENV: Record<string, string> = {
  NODE_ENV: 'test',
  PORT: '3000',
  APP_VERSION: '9.9.9-test',
  REDIS_URL: 'redis://localhost:6379',
  ADDRESS_PROVIDER: 'auto',
  USPS_API_BASE_URL: USPS_BASE_URL,
  USPS_CLIENT_ID: 'test-client-id',
  USPS_CLIENT_SECRET: 'test-client-secret',
  USPS_OAUTH_TOKEN_URL: `${USPS_BASE_URL}/oauth2/v3/token`,
  USPS_TOKEN_BUFFER_SECONDS: '60',
  CENSUS_API_BASE_URL: CENSUS_BASE_URL,
  CENSUS_BENCHMARK: 'Public_AR_Current',
  CENSUS_HTTP_TIMEOUT_MS: '100',
  CACHE_TTL_VALID_SECONDS: '604800',
  CACHE_TTL_UNVERIFIABLE_SECONDS: '3600',
  LOCK_TTL_SECONDS: '5',
  LOCK_POLL_INTERVAL_MS: '100',
  LOCK_POLL_TIMEOUT_MS: '500',
  IDEMPOTENCY_TTL_SECONDS: '600',
  RATE_LIMIT_API_IP_POINTS: '60',
  RATE_LIMIT_API_IP_DURATION_SECONDS: '60',
  RATE_LIMIT_API_CLIENT_POINTS: '120',
  RATE_LIMIT_API_CLIENT_DURATION_SECONDS: '60',
  RATE_LIMIT_USPS_GLOBAL_POINTS: '10',
  RATE_LIMIT_USPS_GLOBAL_DURATION_SECONDS: '1',
  RATE_LIMIT_USPS_IP_POINTS: '30',
  RATE_LIMIT_USPS_IP_DURATION_SECONDS: '60',
  RATE_LIMIT_CENSUS_GLOBAL_POINTS: '20',
  RATE_LIMIT_CENSUS_GLOBAL_DURATION_SECONDS: '1',
  RATE_LIMIT_CENSUS_IP_POINTS: '60',
  RATE_LIMIT_CENSUS_IP_DURATION_SECONDS: '60',
  USPS_HTTP_TIMEOUT_MS: '100',
  USPS_HTTP_RETRY_COUNT: '1',
  USPS_HTTP_RETRY_BASE_DELAY_MS: '1',
};

const setEnv = (overrides: Record<string, string> = {}): void => {
  Object.assign(process.env, BASE_ENV, overrides);
};

type AppExceptionConstructor = new (
  statusCode: number,
  errorCode: ErrorCode,
  message: string,
  details?: Record<string, unknown>,
  headers?: Record<string, string>,
) => Error;

interface ProviderRefs {
  AddressService: new (...args: never[]) => unknown;
  CacheService: new (...args: never[]) => unknown;
  LockService: new (...args: never[]) => unknown;
  RateLimiterService: new (...args: never[]) => unknown;
  AppException: AppExceptionConstructor;
}

const createApp = async (
  envOverrides: Record<string, string> = {},
): Promise<{ app: INestApplication; redis: Redis; providers: ProviderRefs }> => {
  setEnv(envOverrides);
  jest.resetModules();
  const [
    { AppModule },
    { AddressService },
    { CacheService },
    { LockService },
    { RateLimiterService },
    { AppException },
    { HttpExceptionFilter },
  ] = await Promise.all([
    import('../src/app.module'),
    import('../src/address/services/address.service'),
    import('../src/cache/cache.service'),
    import('../src/cache/lock.service'),
    import('../src/rate-limit/rate-limiter.service'),
    import('../src/common/errors/app.exception'),
    import('../src/common/errors/http-exception.filter'),
  ]);
  const redis = new RedisMock() as unknown as Redis;
  await redis.flushall();

  const moduleRef = await Test.createTestingModule({
    imports: [AppModule],
  })
    .overrideProvider(REDIS_CLIENT)
    .useValue(redis)
    .compile();

  const app = moduleRef.createNestApplication();
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidUnknownValues: true,
      transform: true,
    }),
  );
  app.useGlobalFilters(new HttpExceptionFilter());
  await app.init();

  return {
    app,
    redis,
    providers: {
      AddressService,
      CacheService,
      LockService,
      RateLimiterService,
      AppException,
    },
  };
};

const mockUspsToken = (): nock.Scope =>
  nock(USPS_BASE_URL).post('/oauth2/v3/token').reply(200, {
    access_token: 'token-1',
    expires_in: 3600,
  });

const mockUspsAddress = (responseBody: Record<string, unknown>): nock.Scope =>
  nock(USPS_BASE_URL).get('/addresses/v3/address').query(true).reply(200, responseBody);

const mockCensusAddress = (
  address: string,
  responseBody: Record<string, unknown>,
): nock.Scope =>
  nock(CENSUS_BASE_URL)
    .get('/geocoder/locations/onelineaddress')
    .query({
      address,
      benchmark: 'Public_AR_Current',
      format: 'json',
    })
    .reply(200, responseBody);

describe('POST /validate-address (e2e)', () => {
  beforeEach(() => {
    nock.cleanAll();
    nock.disableNetConnect();
    nock.enableNetConnect(/(127\.0\.0\.1|localhost)/);
  });

  afterEach(() => {
    nock.cleanAll();
    nock.enableNetConnect();
  });

  it('returns success for a valid address (mock USPS)', async () => {
    const { app, redis } = await createApp();

    mockUspsToken();
    mockUspsAddress({
      address: {
        streetAddress: '123 MAIN ST',
        city: 'NEW YORK',
        state: 'NY',
        ZIPCode: '10001',
        ZIPPlus4: '1234',
      },
      additionalInfo: {
        DPVConfirmation: 'Y',
      },
    });

    const response = await request(app.getHttpServer())
      .post('/validate-address')
      .set('X-Request-Id', 'req-success-1')
      .send({ address: '123 Main St, New York, NY 10001' })
      .expect(200);

    expect(response.body.requestId).toBe('req-success-1');
    expect(response.body.status).toBe('corrected');
    expect(response.body.standardizedAddress.zip4).toBe('1234');
    expect(response.body.source).toBe('USPS');
    expect(response.body.cache.hit).toBe(false);

    await app.close();
    await redis.quit();
  });

  it('uses cache hit and avoids repeated USPS call', async () => {
    const { app, redis } = await createApp();

    const scope = mockUspsToken();
    const addressScope = mockUspsAddress({
      address: {
        streetAddress: '123 MAIN ST',
        city: 'NEW YORK',
        state: 'NY',
        ZIPCode: '10001',
      },
      additionalInfo: {
        DPVConfirmation: 'Y',
      },
    });

    await request(app.getHttpServer())
      .post('/validate-address')
      .send({ address: '123 Main St, New York, NY 10001' })
      .expect(200);

    const second = await request(app.getHttpServer())
      .post('/validate-address')
      .send({ address: '123 Main St, New York, NY 10001' })
      .expect(200);

    expect(second.body.cache.hit).toBe(true);
    expect(scope.isDone()).toBe(true);
    expect(addressScope.isDone()).toBe(true);

    await app.close();
    await redis.quit();
  });

  it('replays response when Idempotency-Key repeats', async () => {
    const { app, redis } = await createApp();

    const tokenScope = mockUspsToken();
    const addressScope = mockUspsAddress({
      address: {
        streetAddress: '500 BROAD ST',
        city: 'SEATTLE',
        state: 'WA',
        ZIPCode: '98109',
      },
      additionalInfo: {
        DPVConfirmation: 'Y',
      },
    });

    await request(app.getHttpServer())
      .post('/validate-address')
      .set('X-Client-Id', 'client-1')
      .set('Idempotency-Key', 'idem-123')
      .send({ address: '500 Broad St, Seattle, WA 98109' })
      .expect(200);

    const replay = await request(app.getHttpServer())
      .post('/validate-address')
      .set('X-Client-Id', 'client-1')
      .set('Idempotency-Key', 'idem-123')
      .send({ address: '500 Broad St, Seattle, WA 98109' })
      .expect(200);

    expect(replay.body.cache.hit).toBe(true);
    expect(replay.body.warnings).toContain('Idempotency replay');
    expect(tokenScope.isDone()).toBe(true);
    expect(addressScope.isDone()).toBe(true);

    await app.close();
    await redis.quit();
  });

  it('stores idempotency when first keyed request is served from address cache', async () => {
    const { app, redis } = await createApp();

    const tokenScope = mockUspsToken();
    const addressScope = mockUspsAddress({
      address: {
        streetAddress: '77 BROADWAY',
        city: 'NEW YORK',
        state: 'NY',
        ZIPCode: '10010',
      },
      additionalInfo: {
        DPVConfirmation: 'Y',
      },
    });

    await request(app.getHttpServer())
      .post('/validate-address')
      .send({ address: '77 Broadway, New York, NY 10010' })
      .expect(200);

    const firstWithKey = await request(app.getHttpServer())
      .post('/validate-address')
      .set('X-Client-Id', 'cache-idem-client')
      .set('Idempotency-Key', 'idem-cache-1')
      .send({ address: '77 Broadway, New York, NY 10010' })
      .expect(200);

    const secondWithKey = await request(app.getHttpServer())
      .post('/validate-address')
      .set('X-Client-Id', 'cache-idem-client')
      .set('Idempotency-Key', 'idem-cache-1')
      .send({ address: '77 Broadway, New York, NY 10010' })
      .expect(200);

    expect(firstWithKey.body.cache.hit).toBe(true);
    expect(firstWithKey.body.warnings).not.toContain('Idempotency replay');
    expect(secondWithKey.body.warnings).toContain('Idempotency replay');
    expect(secondWithKey.body.cache.key).toContain('idem:v1:cache-idem-client:idem-cache-1');
    expect(tokenScope.isDone()).toBe(true);
    expect(addressScope.isDone()).toBe(true);

    await app.close();
    await redis.quit();
  });

  it('returns API rate limit error with headers', async () => {
    const { app, redis, providers } = await createApp();
    const AppExceptionClass = providers.AppException;

    const rateLimiterService = app.get(providers.RateLimiterService) as RateLimiterService;
    const rateLimitHeaders = {
      'X-RateLimit-Limit': '1',
      'X-RateLimit-Remaining': '0',
      'X-RateLimit-Reset': String(Math.floor(Date.now() / 1000) + 60),
      'Retry-After': '60',
    };

    jest
      .spyOn(rateLimiterService, 'consumeApiLimiters')
      .mockResolvedValueOnce({
        'X-RateLimit-Limit': '1',
        'X-RateLimit-Remaining': '0',
        'X-RateLimit-Reset': String(Math.floor(Date.now() / 1000) + 60),
      })
      .mockRejectedValueOnce(
        new AppExceptionClass(
          429,
          'RATE_LIMITED',
          'API per-IP rate limit exceeded',
          { scope: 'api-ip' },
          rateLimitHeaders,
        ),
      );

    mockUspsToken();
    mockUspsAddress({
      address: {
        streetAddress: '123 MAIN ST',
        city: 'NEW YORK',
        state: 'NY',
        ZIPCode: '10001',
      },
      additionalInfo: {
        DPVConfirmation: 'Y',
      },
    });

    await request(app.getHttpServer())
      .post('/validate-address')
      .send({ address: '123 Main St, New York, NY 10001' })
      .expect(200);

    const limited = await request(app.getHttpServer())
      .post('/validate-address')
      .send({ address: '124 Main St, New York, NY 10001' })
      .expect(429);

    expect(limited.body.errorCode).toBe('RATE_LIMITED');
    expect(limited.headers['x-ratelimit-limit']).toBeDefined();
    expect(limited.headers['x-ratelimit-remaining']).toBeDefined();
    expect(limited.headers['x-ratelimit-reset']).toBeDefined();
    expect(limited.headers['retry-after']).toBeDefined();

    await app.close();
    await redis.quit();
  });

  it('blocks by upstream limiter before USPS call', async () => {
    const { app, redis, providers } = await createApp();
    const AppExceptionClass = providers.AppException;

    const rateLimiterService = app.get(providers.RateLimiterService) as RateLimiterService;
    jest
      .spyOn(rateLimiterService, 'consumeUpstreamLimiters')
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(
        new AppExceptionClass(429, 'RATE_LIMITED', 'USPS global rate limit exceeded', {
          scope: 'usps-global',
        }),
      );

    mockUspsToken();
    const scope = mockUspsAddress({
      address: {
        streetAddress: '1 A ST',
        city: 'NEW YORK',
        state: 'NY',
        ZIPCode: '10001',
      },
      additionalInfo: {
        DPVConfirmation: 'Y',
      },
    });

    await request(app.getHttpServer())
      .post('/validate-address')
      .send({ address: '1 A St, New York, NY 10001' })
      .expect(200);

    const second = await request(app.getHttpServer())
      .post('/validate-address')
      .send({ address: '2 A St, New York, NY 10001' })
      .expect(429);

    expect(second.body.errorCode).toBe('RATE_LIMITED');
    expect(scope.isDone()).toBe(true);

    await app.close();
    await redis.quit();
  });

  it('maps USPS timeout to 502 USPS_UPSTREAM_ERROR in USPS-only mode', async () => {
    const { app, redis } = await createApp({
      ADDRESS_PROVIDER: 'usps',
      USPS_HTTP_RETRY_COUNT: '0',
    });

    mockUspsToken();
    nock(USPS_BASE_URL)
      .get('/addresses/v3/address')
      .query(true)
      .delay(250)
      .reply(200, {
        address: {
          streetAddress: '123 MAIN ST',
        },
      });

    const response = await request(app.getHttpServer())
      .post('/validate-address')
      .send({ address: '123 Main St, New York, NY 10001' })
      .expect(502);

    expect(response.body.errorCode).toBe('USPS_UPSTREAM_ERROR');
    expect(response.body.details.upstream).toBe('USPS');

    await app.close();
    await redis.quit();
  });

  it('returns DEPENDENCY_BUSY when lock remains busy', async () => {
    const { app, redis, providers } = await createApp();

    const lockService = app.get(providers.LockService) as LockService;
    jest.spyOn(lockService, 'acquire').mockResolvedValue(false);
    jest.spyOn(lockService, 'waitForCacheValue').mockResolvedValue(null);

    const response = await request(app.getHttpServer())
      .post('/validate-address')
      .send({ address: '123 Main St, New York, NY 10001' })
      .expect(503);

    expect(response.body.errorCode).toBe('DEPENDENCY_BUSY');
    expect(response.headers['retry-after']).toBe('1');

    await app.close();
    await redis.quit();
  });

  it('returns DEPENDENCY_UNAVAILABLE when Redis is unavailable', async () => {
    const { app, redis, providers } = await createApp();
    const AppExceptionClass = providers.AppException;

    const cacheService = app.get(providers.CacheService) as CacheService;
    jest
      .spyOn(cacheService, 'getJson')
      .mockRejectedValue(
        new AppExceptionClass(503, 'DEPENDENCY_UNAVAILABLE', 'Redis dependency unavailable'),
      );

    const response = await request(app.getHttpServer())
      .post('/validate-address')
      .send({ address: '123 Main St, New York, NY 10001' })
      .expect(503);

    expect(response.body.errorCode).toBe('DEPENDENCY_UNAVAILABLE');

    await app.close();
    await redis.quit();
  });

  it('sets and echoes X-Request-Id', async () => {
    const { app, redis, providers } = await createApp();

    jest.spyOn(
      app.get(providers.AddressService) as AddressService,
      'validateAddress',
    ).mockResolvedValue({
      body: {
        requestId: 'external-req-id',
        status: 'unverifiable',
        normalizedInput: 'main st',
        parsed: {
          street: 'main st',
          number: null,
          unit: null,
          city: null,
          state: null,
          zip: null,
        },
        standardizedAddress: {
          street: null,
          number: null,
          unit: null,
          city: null,
          state: null,
          zip: null,
          zip4: null,
        },
        corrections: [],
        warnings: ['mocked'],
        confidence: 0.1,
        source: 'USPS',
        cache: {
          hit: true,
          key: 'mock',
          ttlSeconds: 1,
        },
      },
      rateLimitHeaders: {
        'X-RateLimit-Limit': '60',
        'X-RateLimit-Remaining': '59',
        'X-RateLimit-Reset': '999999',
      },
    });

    const response = await request(app.getHttpServer())
      .post('/validate-address')
      .set('X-Request-Id', 'external-req-id')
      .send({ address: 'main st' })
      .expect(200);

    expect(response.body.requestId).toBe('external-req-id');
    expect(response.headers['x-request-id']).toBe('external-req-id');

    await app.close();
    await redis.quit();
  });

  it('returns success with source=CENSUS when ADDRESS_PROVIDER=census', async () => {
    const { app, redis } = await createApp({
      ADDRESS_PROVIDER: 'census',
      USPS_CLIENT_ID: '',
      USPS_CLIENT_SECRET: '',
    });

    mockCensusAddress('1600 Pennsylvania Ave NW, Washington, DC 20500', {
      result: {
        addressMatches: [
          {
            matchedAddress: '1600 PENNSYLVANIA AVE NW, WASHINGTON, DC, 20500-0003',
            addressComponents: {
              houseNumber: '1600',
              streetName: 'PENNSYLVANIA',
              suffixType: 'AVE',
              preDirection: 'NW',
              city: 'WASHINGTON',
              state: 'DC',
              zip: '20500',
            },
          },
        ],
      },
    });

    const response = await request(app.getHttpServer())
      .post('/validate-address')
      .send({ address: '1600 Pennsylvania Ave NW, Washington, DC 20500' })
      .expect(200);

    expect(response.body.source).toBe('CENSUS');
    expect(response.body.warnings).toContain('Census match is not USPS deliverability verification.');

    await app.close();
    await redis.quit();
  });

  it('falls back to Census in auto mode when USPS token call fails', async () => {
    const { app, redis } = await createApp({ ADDRESS_PROVIDER: 'auto' });

    nock(USPS_BASE_URL).post('/oauth2/v3/token').reply(500, { message: 'oauth unavailable' });

    mockCensusAddress('77 Broadway, New York, NY 10010', {
      result: {
        addressMatches: [
          {
            matchedAddress: '77 BROADWAY, NEW YORK, NY, 10010',
            addressComponents: {
              houseNumber: '77',
              streetName: 'BROADWAY',
              city: 'NEW YORK',
              state: 'NY',
              zip: '10010',
            },
          },
        ],
      },
    });

    const response = await request(app.getHttpServer())
      .post('/validate-address')
      .send({ address: '77 Broadway, New York, NY 10010' })
      .expect(200);

    expect(response.body.source).toBe('CENSUS');
    expect(response.body.status).toMatch(/valid|corrected/);

    await app.close();
    await redis.quit();
  });
});
