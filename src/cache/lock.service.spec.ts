import { LockService } from './lock.service';

describe('LockService', () => {
  const cacheService = {
    setNx: jest.fn(),
    delete: jest.fn(),
    getJson: jest.fn(),
  };

  const configService = {
    get: jest.fn((key: string, fallback: number) => {
      if (key === 'LOCK_TTL_SECONDS') return 5;
      if (key === 'LOCK_POLL_INTERVAL_MS') return 250;
      if (key === 'LOCK_POLL_TIMEOUT_MS') return 2000;
      return fallback;
    }),
  };

  const logger = {
    setContext: jest.fn(),
    debug: jest.fn(),
    warn: jest.fn(),
  };

  let service: LockService;

  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers();
    service = new LockService(cacheService as never, configService as never, logger as never);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('acquires lock with configured ttl', async () => {
    cacheService.setNx.mockResolvedValue(true);

    await expect(service.acquire('lock:key')).resolves.toBe(true);
    expect(cacheService.setNx).toHaveBeenCalledWith('lock:key', '1', 5);
  });

  it('returns false when lock is already held', async () => {
    cacheService.setNx.mockResolvedValue(false);

    await expect(service.acquire('lock:key')).resolves.toBe(false);
    expect(logger.warn).toHaveBeenCalledWith(
      { lockKey: 'lock:key' },
      'Stampede lock busy',
    );
  });

  it('polls cache until value appears', async () => {
    cacheService.getJson
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ schemaVersion: 'v1' });

    const pending = service.waitForCacheValue<{ schemaVersion: string }>('addr:key');

    await jest.advanceTimersByTimeAsync(500);

    await expect(pending).resolves.toEqual({ schemaVersion: 'v1' });
    expect(cacheService.getJson).toHaveBeenCalledTimes(3);
  });

  it('returns null after polling timeout', async () => {
    cacheService.getJson.mockResolvedValue(null);

    const pending = service.waitForCacheValue('addr:key');

    await jest.advanceTimersByTimeAsync(2250);

    await expect(pending).resolves.toBeNull();
  });

  it('swallows release errors and logs warning', async () => {
    const releaseError = new Error('redis unavailable');
    cacheService.delete.mockRejectedValue(releaseError);

    await expect(service.release('lock:key')).resolves.toBeUndefined();
    expect(logger.warn).toHaveBeenCalledWith(
      { lockKey: 'lock:key', err: releaseError },
      'Failed to release lock',
    );
  });
});
