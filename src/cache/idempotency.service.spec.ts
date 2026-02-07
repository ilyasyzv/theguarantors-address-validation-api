import { IdempotencyService } from './idempotency.service';

describe('IdempotencyService', () => {
  const cacheService = {
    getJson: jest.fn(),
    setJson: jest.fn(),
    ttl: jest.fn(),
  };

  const configService = {
    get: jest.fn(() => 600),
  };

  let service: IdempotencyService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new IdempotencyService(cacheService as never, configService as never);
  });

  it('builds a stable idempotency key', () => {
    expect(service.buildKey('client-a', 'idem-1')).toBe('idem:v1:client-a:idem-1');
  });

  it('stores replay payload with configured ttl', async () => {
    await service.store('idem:v1:client:key', { status: 'ok' });

    expect(cacheService.setJson).toHaveBeenCalledWith(
      'idem:v1:client:key',
      {
        schemaVersion: 'v1',
        response: { status: 'ok' },
      },
      600,
    );
  });

  it('returns replay payload with ttl when present', async () => {
    cacheService.getJson.mockResolvedValue({
      schemaVersion: 'v1',
      response: { status: 'ok' },
    });
    cacheService.ttl.mockResolvedValue(530);

    await expect(service.getReplay('idem:v1:client:key')).resolves.toEqual({
      data: { status: 'ok' },
      ttlSeconds: 530,
    });
  });

  it('returns null when replay key does not exist', async () => {
    cacheService.getJson.mockResolvedValue(null);

    await expect(service.getReplay('idem:v1:missing')).resolves.toBeNull();
  });
});
