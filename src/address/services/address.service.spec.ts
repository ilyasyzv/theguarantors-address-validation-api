import { AppException } from '../../common/errors/app.exception';
import { ADDRESS_CACHE_SCHEMA_VERSION } from '../../cache/cache.keys';

import { AddressService } from './address.service';
import type { NormalizationService } from './normalization.service';
import type { ParsingService } from './parsing.service';
import type { StatusDerivationService } from './status-derivation.service';

interface ServiceOptions {
  provider?: 'usps' | 'census' | 'auto';
  uspsClientId?: string;
  uspsClientSecret?: string;
}

describe('AddressService', () => {
  const normalizationService: Pick<NormalizationService, 'normalize'> = {
    normalize: jest.fn((value: string) => value.trim()),
  };

  const parsingService: Pick<ParsingService, 'parse'> = {
    parse: jest.fn(() => ({
      parsed: {
        street: 'Main St',
        number: '123',
        unit: null,
        city: 'NEW YORK',
        state: 'NY',
        zip: '10001',
      },
      warnings: [],
    })),
  };

  const statusDerivationService: Pick<StatusDerivationService, 'derive'> = {
    derive: jest.fn(({ parseWarnings, verificationResult }) => ({
      status: verificationResult.deliverable ? 'valid' : 'unverifiable',
      standardizedAddress: verificationResult.standardizedAddress,
      corrections: [],
      warnings: [...parseWarnings, ...verificationResult.warnings],
      confidence: verificationResult.deliverable ? 0.9 : 0.3,
    })),
  };

  const cacheService = {
    getJson: jest.fn(),
    ttl: jest.fn(),
    setJson: jest.fn(),
  };

  const idempotencyService = {
    buildKey: jest.fn(() => 'idem:v1:client:key1'),
    getReplay: jest.fn(),
    store: jest.fn(),
  };

  const lockService = {
    acquire: jest.fn(),
    waitForCacheValue: jest.fn(),
    release: jest.fn(),
  };

  const rateLimiterService = {
    consumeApiLimiters: jest.fn(),
    consumeUpstreamLimiters: jest.fn(),
  };

  const uspsClient = {
    validateAddress: jest.fn(),
  };

  const censusClient = {
    validateAddress: jest.fn(),
  };

  const logger = {
    setContext: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  };

  const createService = (options: ServiceOptions = {}): AddressService => {
    const {
      provider = 'auto',
      uspsClientId = 'configured-client',
      uspsClientSecret = 'configured-secret',
    } = options;

    const configService = {
      get: jest.fn((key: string, fallback: number | string) => {
        if (key === 'CACHE_TTL_VALID_SECONDS') return 604800;
        if (key === 'CACHE_TTL_UNVERIFIABLE_SECONDS') return 3600;
        if (key === 'ADDRESS_PROVIDER') return provider;
        if (key === 'USPS_CLIENT_ID') return uspsClientId;
        if (key === 'USPS_CLIENT_SECRET') return uspsClientSecret;
        return fallback;
      }),
    };

    return new AddressService(
      normalizationService as never,
      parsingService as never,
      statusDerivationService as never,
      cacheService as never,
      idempotencyService as never,
      lockService as never,
      rateLimiterService as never,
      uspsClient as never,
      censusClient as never,
      configService as never,
      logger as never,
    );
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('returns cached result and avoids provider calls', async () => {
    const service = createService();

    cacheService.getJson.mockResolvedValueOnce({
      schemaVersion: ADDRESS_CACHE_SCHEMA_VERSION,
      result: {
        requestId: 'old-id',
        status: 'valid',
        normalizedInput: '123 Main St',
        parsed: {
          street: 'Main St',
          number: '123',
          unit: null,
          city: 'NEW YORK',
          state: 'NY',
          zip: '10001',
        },
        standardizedAddress: {
          street: 'Main St',
          number: '123',
          unit: null,
          city: 'NEW YORK',
          state: 'NY',
          zip: '10001',
          zip4: null,
        },
        corrections: [],
        warnings: [],
        confidence: 0.98,
        source: 'USPS',
        cache: { hit: false, key: 'addr:v1:x', ttlSeconds: 10 },
      },
    });
    cacheService.ttl.mockResolvedValue(500);

    const result = await service.validateAddress(
      { address: '123 Main St' },
      {
        requestId: 'new-id',
        ip: '1.1.1.1',
      },
    );

    expect(result.body.cache.hit).toBe(true);
    expect(result.body.requestId).toBe('new-id');
    expect(uspsClient.validateAddress).not.toHaveBeenCalled();
    expect(censusClient.validateAddress).not.toHaveBeenCalled();
  });

  it('stores idempotency replay when serving response from address cache', async () => {
    const service = createService();

    cacheService.getJson.mockResolvedValueOnce({
      schemaVersion: ADDRESS_CACHE_SCHEMA_VERSION,
      result: {
        requestId: 'old-id',
        status: 'valid',
        normalizedInput: '123 Main St',
        parsed: {
          street: 'Main St',
          number: '123',
          unit: null,
          city: 'NEW YORK',
          state: 'NY',
          zip: '10001',
        },
        standardizedAddress: {
          street: 'Main St',
          number: '123',
          unit: null,
          city: 'NEW YORK',
          state: 'NY',
          zip: '10001',
          zip4: null,
        },
        corrections: [],
        warnings: [],
        confidence: 0.98,
        source: 'USPS',
        cache: { hit: false, key: 'addr:v1:x', ttlSeconds: 10 },
      },
    });
    cacheService.ttl.mockResolvedValue(500);

    await service.validateAddress(
      { address: '123 Main St' },
      {
        requestId: 'new-id',
        ip: '1.1.1.1',
        clientId: 'client-1',
        idempotencyKey: 'idem-key-1',
      },
    );

    expect(idempotencyService.store).toHaveBeenCalledTimes(1);
    expect(idempotencyService.store).toHaveBeenCalledWith(
      'idem:v1:client:key1',
      expect.objectContaining({
        requestId: 'new-id',
        cache: expect.objectContaining({
          hit: true,
        }),
      }),
    );
  });

  it('uses Census provider when ADDRESS_PROVIDER=census', async () => {
    const service = createService({ provider: 'census' });

    cacheService.getJson.mockResolvedValue(null);
    rateLimiterService.consumeApiLimiters.mockResolvedValue({
      'X-RateLimit-Limit': '60',
      'X-RateLimit-Remaining': '59',
      'X-RateLimit-Reset': '12345',
    });
    rateLimiterService.consumeUpstreamLimiters.mockResolvedValue(undefined);
    lockService.acquire.mockResolvedValue(true);
    cacheService.ttl.mockResolvedValue(604800);
    censusClient.validateAddress.mockResolvedValue({
      provider: 'CENSUS',
      deliverable: true,
      warnings: [],
      raw: {},
      standardizedAddress: {
        street: 'Main St',
        number: '123',
        unit: null,
        city: 'NEW YORK',
        state: 'NY',
        zip: '10001',
        zip4: null,
      },
    });

    const result = await service.validateAddress(
      { address: '123 Main St' },
      {
        requestId: 'req-census',
        ip: '2.2.2.2',
      },
    );

    expect(censusClient.validateAddress).toHaveBeenCalledTimes(1);
    expect(uspsClient.validateAddress).not.toHaveBeenCalled();
    expect(result.body.source).toBe('CENSUS');
    expect(lockService.release).toHaveBeenCalled();
  });

  it('falls back to Census in auto mode when USPS is not configured', async () => {
    const service = createService({ provider: 'auto', uspsClientId: '', uspsClientSecret: '' });

    cacheService.getJson.mockResolvedValue(null);
    rateLimiterService.consumeApiLimiters.mockResolvedValue({
      'X-RateLimit-Limit': '60',
      'X-RateLimit-Remaining': '59',
      'X-RateLimit-Reset': '12345',
    });
    rateLimiterService.consumeUpstreamLimiters.mockResolvedValue(undefined);
    lockService.acquire.mockResolvedValue(true);
    cacheService.ttl.mockResolvedValue(604800);
    censusClient.validateAddress.mockResolvedValue({
      provider: 'CENSUS',
      deliverable: true,
      warnings: [],
      raw: {},
      standardizedAddress: {
        street: 'Main St',
        number: '123',
        unit: null,
        city: 'NEW YORK',
        state: 'NY',
        zip: '10001',
        zip4: null,
      },
    });

    const result = await service.validateAddress(
      { address: '123 Main St' },
      {
        requestId: 'req-auto-misconfigured',
        ip: '3.3.3.3',
      },
    );

    expect(uspsClient.validateAddress).not.toHaveBeenCalled();
    expect(censusClient.validateAddress).toHaveBeenCalledTimes(1);
    expect(result.body.source).toBe('CENSUS');
  });

  it('falls back to Census in auto mode when USPS upstream fails', async () => {
    const service = createService({ provider: 'auto' });

    cacheService.getJson.mockResolvedValue(null);
    rateLimiterService.consumeApiLimiters.mockResolvedValue({
      'X-RateLimit-Limit': '60',
      'X-RateLimit-Remaining': '59',
      'X-RateLimit-Reset': '12345',
    });
    rateLimiterService.consumeUpstreamLimiters.mockResolvedValue(undefined);
    lockService.acquire.mockResolvedValue(true);
    cacheService.ttl.mockResolvedValue(604800);

    uspsClient.validateAddress.mockRejectedValue(
      new AppException(502, 'USPS_UPSTREAM_ERROR', 'USPS request timed out', {
        upstream: 'USPS',
        retryable: true,
      }),
    );

    censusClient.validateAddress.mockResolvedValue({
      provider: 'CENSUS',
      deliverable: true,
      warnings: [],
      raw: {},
      standardizedAddress: {
        street: 'Main St',
        number: '123',
        unit: null,
        city: 'NEW YORK',
        state: 'NY',
        zip: '10001',
        zip4: null,
      },
    });

    const result = await service.validateAddress(
      { address: '123 Main St' },
      {
        requestId: 'req-auto-fallback',
        ip: '4.4.4.4',
      },
    );

    expect(uspsClient.validateAddress).toHaveBeenCalledTimes(1);
    expect(censusClient.validateAddress).toHaveBeenCalledTimes(1);
    expect(rateLimiterService.consumeUpstreamLimiters).toHaveBeenNthCalledWith(1, '4.4.4.4', 'usps');
    expect(rateLimiterService.consumeUpstreamLimiters).toHaveBeenNthCalledWith(2, '4.4.4.4', 'census');
    expect(result.body.source).toBe('CENSUS');
  });

  it('does not fallback when ADDRESS_PROVIDER=usps and USPS fails', async () => {
    const service = createService({ provider: 'usps' });

    cacheService.getJson.mockResolvedValue(null);
    rateLimiterService.consumeApiLimiters.mockResolvedValue({
      'X-RateLimit-Limit': '60',
      'X-RateLimit-Remaining': '59',
      'X-RateLimit-Reset': '12345',
    });
    rateLimiterService.consumeUpstreamLimiters.mockResolvedValue(undefined);
    lockService.acquire.mockResolvedValue(true);

    uspsClient.validateAddress.mockRejectedValue(
      new AppException(502, 'USPS_UPSTREAM_ERROR', 'USPS request timed out', {
        upstream: 'USPS',
        retryable: true,
      }),
    );

    await expect(
      service.validateAddress(
        { address: '123 Main St' },
        {
          requestId: 'req-usps-only',
          ip: '5.5.5.5',
        },
      ),
    ).rejects.toMatchObject({
      errorCode: 'USPS_UPSTREAM_ERROR',
    });

    expect(censusClient.validateAddress).not.toHaveBeenCalled();
  });

  it('returns dependency busy when lock cannot be acquired and cache remains empty', async () => {
    const service = createService();

    cacheService.getJson.mockResolvedValue(null);
    rateLimiterService.consumeApiLimiters.mockResolvedValue({
      'X-RateLimit-Limit': '60',
      'X-RateLimit-Remaining': '59',
      'X-RateLimit-Reset': '12345',
    });
    lockService.acquire.mockResolvedValue(false);
    lockService.waitForCacheValue.mockResolvedValue(null);

    await expect(
      service.validateAddress(
        { address: '123 Main St' },
        {
          requestId: 'req-busy',
          ip: '6.6.6.6',
        },
      ),
    ).rejects.toMatchObject({
      errorCode: 'DEPENDENCY_BUSY',
    });

    expect(uspsClient.validateAddress).not.toHaveBeenCalled();
    expect(censusClient.validateAddress).not.toHaveBeenCalled();
  });
});
