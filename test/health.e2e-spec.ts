import { ValidationPipe } from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type Redis from 'ioredis';
import RedisMock from 'ioredis-mock';
import nock from 'nock';
import request from 'supertest';

import { REDIS_CLIENT } from '../src/cache/cache.constants';
import type { CacheService } from '../src/cache/cache.service';

const USPS_BASE_URL = 'https://usps.int.test';

const setEnv = (): void => {
  Object.assign(process.env, {
    NODE_ENV: 'test',
    PORT: '3000',
    APP_VERSION: '9.9.9-test',
    REDIS_URL: 'redis://localhost:6379',
    USPS_API_BASE_URL: USPS_BASE_URL,
    USPS_CLIENT_ID: 'test-client-id',
    USPS_CLIENT_SECRET: 'test-client-secret',
    USPS_OAUTH_TOKEN_URL: `${USPS_BASE_URL}/oauth2/v3/token`,
    USPS_TOKEN_BUFFER_SECONDS: '60',
    CACHE_TTL_VALID_SECONDS: '604800',
    CACHE_TTL_UNVERIFIABLE_SECONDS: '3600',
    LOCK_TTL_SECONDS: '5',
    LOCK_POLL_INTERVAL_MS: '250',
    LOCK_POLL_TIMEOUT_MS: '2000',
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
  });
};

const createApp = async (): Promise<{
  app: INestApplication;
  redis: Redis;
  providers: { CacheService: new (...args: never[]) => unknown };
}> => {
  setEnv();
  jest.resetModules();
  const [{ AppModule }, { CacheService }, { HttpExceptionFilter }] = await Promise.all([
    import('../src/app.module'),
    import('../src/cache/cache.service'),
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
    providers: { CacheService },
  };
};

describe('GET /health (e2e)', () => {
  beforeEach(() => {
    nock.cleanAll();
    nock.disableNetConnect();
    nock.enableNetConnect(/(127\.0\.0\.1|localhost)/);
  });

  afterEach(() => {
    nock.cleanAll();
    nock.enableNetConnect();
  });

  it('returns healthy status when redis is up', async () => {
    const { app, redis } = await createApp();

    const response = await request(app.getHttpServer()).get('/health').expect(200);

    expect(response.body.status).toBe('ok');
    expect(response.body.redis).toBe('up');
    expect(response.body.version).toBe('9.9.9-test');
    expect(response.body.uptimeSeconds).toBeGreaterThanOrEqual(0);

    await app.close();
    await redis.quit();
  });

  it('returns degraded status when redis is down', async () => {
    const { app, redis, providers } = await createApp();

    const cacheService = app.get(providers.CacheService) as CacheService;
    jest.spyOn(cacheService, 'ping').mockResolvedValue(false);

    const response = await request(app.getHttpServer()).get('/health').expect(200);

    expect(response.body.status).toBe('degraded');
    expect(response.body.redis).toBe('down');

    await app.close();
    await redis.quit();
  });

  it('returns internal metrics snapshot shape', async () => {
    const { app, redis } = await createApp();

    const response = await request(app.getHttpServer()).get('/internal/metrics').expect(200);

    expect(response.body.generatedAt).toEqual(expect.any(String));
    expect(response.body.uptimeSeconds).toEqual(expect.any(Number));
    expect(response.body.counters).toBeDefined();
    expect(response.body.latencyMs).toBeDefined();
    expect(response.body.slo).toBeDefined();
    expect(response.body.slo.targets.minSuccessRate).toBe(0.99);
    expect(response.body.slo.targets.maxP95LatencyMs).toBe(1200);

    await app.close();
    await redis.quit();
  });
});
