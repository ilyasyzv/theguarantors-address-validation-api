import { AppException } from '../common/errors/app.exception';

import { CacheService } from './cache.service';

describe('CacheService', () => {
  const redis = {
    ping: jest.fn(),
    get: jest.fn(),
    set: jest.fn(),
    ttl: jest.fn(),
    del: jest.fn(),
  };

  const logger = {
    setContext: jest.fn(),
    error: jest.fn(),
  };

  let service: CacheService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new CacheService(redis as never, logger as never);
  });

  it('handles ping success and failures', async () => {
    redis.ping.mockResolvedValueOnce('PONG');
    redis.ping.mockRejectedValueOnce(new Error('down'));

    await expect(service.ping()).resolves.toBe(true);
    await expect(service.ping()).resolves.toBe(false);
  });

  it('serializes and deserializes json payloads with schemaVersion', async () => {
    const payload = {
      schemaVersion: 'v1',
      result: { status: 'valid' },
    };

    redis.set.mockResolvedValue('OK');
    redis.get.mockResolvedValue(JSON.stringify(payload));

    await service.setJson('addr:v1:test', payload, 10);
    const result = await service.getJson<typeof payload>('addr:v1:test');

    expect(redis.set).toHaveBeenCalledWith('addr:v1:test', JSON.stringify(payload), 'EX', 10);
    expect(result).toEqual(payload);
  });

  it('returns ttl in seconds and floor at zero', async () => {
    redis.ttl.mockResolvedValueOnce(123).mockResolvedValueOnce(-1);

    await expect(service.ttl('foo')).resolves.toBe(123);
    await expect(service.ttl('foo')).resolves.toBe(0);
  });

  it('maps redis errors to DEPENDENCY_UNAVAILABLE', async () => {
    redis.get.mockRejectedValue(new Error('boom'));

    await expect(service.getJson('foo')).rejects.toBeInstanceOf(AppException);
    await expect(service.getJson('foo')).rejects.toMatchObject({
      errorCode: 'DEPENDENCY_UNAVAILABLE',
    });
  });
});
