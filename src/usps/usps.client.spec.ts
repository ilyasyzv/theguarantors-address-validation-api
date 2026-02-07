import nock from 'nock';

import { USPS_TOKEN_KEY } from '../cache/cache.keys';
import { AppException } from '../common/errors/app.exception';

import { SimpleCircuitBreaker, UspsClient } from './usps.client';

const BASE_URL = 'https://usps.example.com';

const createConfigService = (overrides: Record<string, string | number> = {}) => ({
  get: (key: string, fallback?: string | number) => {
    const defaults: Record<string, string | number> = {
      USPS_API_BASE_URL: BASE_URL,
      USPS_OAUTH_TOKEN_URL: `${BASE_URL}/oauth2/v3/token`,
      USPS_CLIENT_ID: 'client-id',
      USPS_CLIENT_SECRET: 'client-secret',
      USPS_HTTP_TIMEOUT_MS: 200,
      USPS_HTTP_RETRY_COUNT: 2,
      USPS_HTTP_RETRY_BASE_DELAY_MS: 1,
      USPS_TOKEN_BUFFER_SECONDS: 60,
    };
    return overrides[key] ?? defaults[key] ?? fallback;
  },
  getOrThrow: (key: string) => {
    const requiredDefaults: Record<string, string> = {
      USPS_API_BASE_URL: BASE_URL,
      USPS_CLIENT_ID: 'client-id',
      USPS_CLIENT_SECRET: 'client-secret',
    };
    const value = overrides[key] ?? requiredDefaults[key];
    if (value === undefined) {
      throw new Error(`Missing ${key}`);
    }
    return String(value);
  },
});

describe('SimpleCircuitBreaker', () => {
  it('opens after threshold and transitions to half-open after cooldown', () => {
    const breaker = new SimpleCircuitBreaker(2, 5000);

    breaker.onFailure(0);
    expect(breaker.snapshot().state).toBe('closed');

    breaker.onFailure(100);
    expect(breaker.snapshot().state).toBe('open');

    expect(breaker.allowRequest(2000)).toBe(false);
    expect(breaker.allowRequest(6000)).toBe(true);
    expect(breaker.snapshot().state).toBe('half_open');

    breaker.onSuccess();
    expect(breaker.snapshot().state).toBe('closed');
  });

  it('re-opens when half-open probe fails', () => {
    const breaker = new SimpleCircuitBreaker(1, 1000);

    breaker.onFailure(0);
    expect(breaker.snapshot().state).toBe('open');
    expect(breaker.allowRequest(1500)).toBe(true);
    expect(breaker.snapshot().state).toBe('half_open');

    breaker.onFailure(1600);
    expect(breaker.snapshot().state).toBe('open');
  });
});

describe('UspsClient', () => {
  const logger = {
    setContext: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  };

  const store = new Map<string, unknown>();
  const cacheService = {
    getJson: jest.fn(async (key: string) => store.get(key) ?? null),
    setJson: jest.fn(async (key: string, value: unknown) => {
      store.set(key, value);
    }),
    delete: jest.fn(async (key: string) => {
      store.delete(key);
    }),
  };

  beforeEach(() => {
    store.clear();
    jest.clearAllMocks();
    nock.cleanAll();
    nock.disableNetConnect();
  });

  afterEach(() => {
    nock.cleanAll();
    nock.enableNetConnect();
  });

  it('uses cached token without OAuth call when token exists', async () => {
    store.set(USPS_TOKEN_KEY, { token: 'cached-token' });

    const client = new UspsClient(
      createConfigService() as never,
      cacheService as never,
      logger as never,
    );

    const token = await client.getAccessToken();

    expect(token).toBe('cached-token');
    expect(cacheService.setJson).not.toHaveBeenCalled();
  });

  it('derives token URL from base URL and uses JSON oauth request body', async () => {
    nock(BASE_URL)
      .post('/oauth2/v3/token', {
        grant_type: 'client_credentials',
        client_id: 'client-id',
        client_secret: 'client-secret',
      })
      .reply(200, { access_token: 'derived-token' });

    const client = new UspsClient(
      createConfigService({ USPS_OAUTH_TOKEN_URL: '  ' }) as never,
      cacheService as never,
      logger as never,
    );

    const token = await client.getAccessToken();

    expect(token).toBe('derived-token');
    expect(cacheService.setJson).toHaveBeenCalledWith(
      USPS_TOKEN_KEY,
      { token: 'derived-token' },
      240,
    );
  });

  it('builds USPS GET query params from parsed components', async () => {
    nock(BASE_URL)
      .post('/oauth2/v3/token')
      .reply(200, { access_token: 'token-1', expires_in: 3600 });

    const scope = nock(BASE_URL)
      .get('/addresses/v3/address')
      .query({
        streetAddress: '123 Main St',
        secondaryAddress: 'UNIT 5',
        city: 'NEW YORK',
        state: 'NY',
        ZIPCode: '10001',
      })
      .reply(200, {
        address: {
          streetAddress: '123 MAIN ST',
          secondaryAddress: 'APT 5',
          city: 'NEW YORK',
          state: 'NY',
          ZIPCode: '10001',
          ZIPPlus4: '1234',
        },
        additionalInfo: {
          DPVConfirmation: 'Y',
        },
      });

    const client = new UspsClient(
      createConfigService() as never,
      cacheService as never,
      logger as never,
    );

    const result = await client.validateAddress({
      freeform: '123 Main St Apt 5, New York, NY 10001',
      parsed: {
        street: 'Main St',
        number: '123',
        unit: 'UNIT 5',
        city: 'NEW YORK',
        state: 'NY',
        zip: '10001',
      },
    });

    expect(scope.isDone()).toBe(true);
    expect(result.provider).toBe('USPS');
    expect(result.deliverable).toBe(true);
    expect(result.standardizedAddress.number).toBe('123');
    expect(result.standardizedAddress.street).toBe('MAIN ST');
    expect(result.standardizedAddress.unit).toBe('APT 5');
    expect(result.standardizedAddress.zip).toBe('10001');
    expect(result.standardizedAddress.zip4).toBe('1234');
  });

  it('retries USPS validate call and succeeds', async () => {
    nock(BASE_URL)
      .post('/oauth2/v3/token')
      .reply(200, { access_token: 'token-1', expires_in: 3600 });

    const scope = nock(BASE_URL)
      .get('/addresses/v3/address')
      .query(true)
      .reply(500, { message: 'upstream error' })
      .get('/addresses/v3/address')
      .query(true)
      .reply(200, {
        address: {
          streetAddress: '123 MAIN ST',
          city: 'NEW YORK',
          state: 'NY',
          ZIPCode: '10001-1234',
        },
        additionalInfo: {
          DPVConfirmation: 'S',
        },
      });

    const client = new UspsClient(
      createConfigService() as never,
      cacheService as never,
      logger as never,
    );

    const result = await client.validateAddress({ freeform: '123 Main St, New York, NY 10001' });

    expect(result.deliverable).toBe(true);
    expect(result.standardizedAddress.zip).toBe('10001');
    expect(result.standardizedAddress.zip4).toBe('1234');
    expect(scope.isDone()).toBe(true);
  });

  it('maps USPS timeout to USPS_UPSTREAM_ERROR', async () => {
    nock(BASE_URL)
      .post('/oauth2/v3/token')
      .reply(200, { access_token: 'token-1', expires_in: 3600 });

    nock(BASE_URL).get('/addresses/v3/address').query(true).delay(100).reply(200, {
      address: { streetAddress: '123 MAIN ST' },
    });

    const client = new UspsClient(
      createConfigService({ USPS_HTTP_TIMEOUT_MS: 30, USPS_HTTP_RETRY_COUNT: 0 }) as never,
      cacheService as never,
      logger as never,
    );

    await expect(
      client.validateAddress({ freeform: '123 Main St, New York, NY 10001' }),
    ).rejects.toMatchObject({
      errorCode: 'USPS_UPSTREAM_ERROR',
    });
  });

  it('maps non-retryable USPS 400 errors', async () => {
    nock(BASE_URL)
      .post('/oauth2/v3/token')
      .reply(200, { access_token: 'token-1', expires_in: 3600 });

    nock(BASE_URL).get('/addresses/v3/address').query(true).reply(400, { message: 'bad address' });

    const client = new UspsClient(
      createConfigService({ USPS_HTTP_RETRY_COUNT: 0 }) as never,
      cacheService as never,
      logger as never,
    );

    try {
      await client.validateAddress({ freeform: 'bad' });
      throw new Error('expected validateAddress to throw');
    } catch (error) {
      expect(error).toBeInstanceOf(AppException);
      expect(error).toMatchObject({ errorCode: 'USPS_UPSTREAM_ERROR' });
    }
  });

  it('rethrows AppException raised while caching OAuth token', async () => {
    nock(BASE_URL)
      .post('/oauth2/v3/token')
      .reply(200, { access_token: 'token-1', expires_in: 3600 });

    const expected = new AppException(
      503,
      'DEPENDENCY_UNAVAILABLE',
      'Redis dependency unavailable',
    );
    cacheService.setJson.mockRejectedValueOnce(expected);

    const client = new UspsClient(
      createConfigService() as never,
      cacheService as never,
      logger as never,
    );

    await expect(client.getAccessToken()).rejects.toBe(expected);
  });

  it('deletes cached token on unauthorized USPS response', async () => {
    store.set(USPS_TOKEN_KEY, { token: 'cached-token' });
    nock(BASE_URL).get('/addresses/v3/address').query(true).reply(401, { message: 'unauthorized' });

    const client = new UspsClient(
      createConfigService({ USPS_HTTP_RETRY_COUNT: 0 }) as never,
      cacheService as never,
      logger as never,
    );

    await expect(client.validateAddress({ freeform: '123 Main St' })).rejects.toMatchObject({
      errorCode: 'USPS_UPSTREAM_ERROR',
    });
    expect(cacheService.delete).toHaveBeenCalledWith(USPS_TOKEN_KEY);
  });

  it('opens circuit after repeated failures and short-circuits next call', async () => {
    store.set(USPS_TOKEN_KEY, { token: 'cached-token' });

    const scope = nock(BASE_URL)
      .get('/addresses/v3/address')
      .query(true)
      .times(3)
      .reply(500, { message: 'temporary failure' });

    const client = new UspsClient(
      createConfigService({ USPS_HTTP_RETRY_COUNT: 0 }) as never,
      cacheService as never,
      logger as never,
    );

    await expect(client.validateAddress({ freeform: 'a' })).rejects.toMatchObject({
      errorCode: 'USPS_UPSTREAM_ERROR',
    });
    await expect(client.validateAddress({ freeform: 'b' })).rejects.toMatchObject({
      errorCode: 'USPS_UPSTREAM_ERROR',
    });
    await expect(client.validateAddress({ freeform: 'c' })).rejects.toMatchObject({
      errorCode: 'USPS_UPSTREAM_ERROR',
    });

    await expect(client.validateAddress({ freeform: 'd' })).rejects.toMatchObject({
      errorCode: 'USPS_UPSTREAM_ERROR',
      details: { circuitOpen: true },
    });
    expect(scope.isDone()).toBe(true);
  });

  it('maps array candidate payloads and filters warning entries', async () => {
    store.set(USPS_TOKEN_KEY, { token: 'cached-token' });
    nock(BASE_URL).get('/addresses/v3/address').query(true).reply(200, {
      addresses: [
        {
          primaryNumber: '77',
          streetName: 'BROADWAY',
          cityName: 'NEW YORK',
          stateCode: 'ny',
          ZIPCode: '10010',
        },
      ],
      warnings: ['delivery point uncertain', { code: 'W1' }],
    });

    const client = new UspsClient(
      createConfigService() as never,
      cacheService as never,
      logger as never,
    );

    const result = await client.validateAddress({ freeform: '77 broadway new york' });

    expect(result.deliverable).toBe(false);
    expect(result.provider).toBe('USPS');
    expect(result.standardizedAddress.number).toBe('77');
    expect(result.standardizedAddress.state).toBe('NY');
    expect(result.warnings).toEqual(['delivery point uncertain']);
  });
});
