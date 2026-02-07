import { MetricsService } from './metrics.service';

describe('MetricsService', () => {
  const logger = {
    setContext: jest.fn(),
    info: jest.fn(),
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('records success/error counters and exposes snapshot', () => {
    const service = new MetricsService(logger as never);

    service.recordValidationSuccess({
      status: 'valid',
      source: 'USPS',
      latencyMs: 30,
      cacheHit: true,
      idempotencyReplay: false,
    });
    service.recordValidationError({
      errorCode: 'USPS_UPSTREAM_ERROR',
      latencyMs: 75,
    });

    const snapshot = service.getSnapshot();

    expect(snapshot.counters.total).toBe(2);
    expect(snapshot.counters.success).toBe(1);
    expect(snapshot.counters.errors).toBe(1);
    expect(snapshot.counters.byStatus.valid).toBe(1);
    expect(snapshot.counters.bySource.USPS).toBe(1);
    expect(snapshot.counters.cacheHits).toBe(1);
    expect(snapshot.counters.errorsByCode.USPS_UPSTREAM_ERROR).toBe(1);
    expect(snapshot.latencyMs.sampleCount).toBe(2);
    expect(snapshot.slo.successRate).toBe(0.5);
  });

  it('tracks idempotency replay counter and rounds rates', () => {
    const service = new MetricsService(logger as never);

    service.recordValidationSuccess({
      status: 'corrected',
      source: 'CENSUS',
      latencyMs: 12,
      cacheHit: false,
      idempotencyReplay: true,
    });
    service.recordValidationSuccess({
      status: 'unverifiable',
      source: 'CENSUS',
      latencyMs: 20,
      cacheHit: false,
      idempotencyReplay: false,
    });
    service.recordValidationError({
      errorCode: 'RATE_LIMITED',
      latencyMs: 14,
    });

    const snapshot = service.getSnapshot();

    expect(snapshot.counters.idempotencyReplays).toBe(1);
    expect(snapshot.counters.bySource.CENSUS).toBe(2);
    expect(snapshot.slo.successRate).toBeCloseTo(0.6667, 4);
    expect(snapshot.slo.errorRate).toBeCloseTo(0.3333, 4);
  });

  it('caps latency samples and computes percentile stats', () => {
    const service = new MetricsService(logger as never);

    for (let idx = 1; idx <= 5100; idx += 1) {
      service.recordValidationSuccess({
        status: 'valid',
        source: 'USPS',
        latencyMs: idx,
        cacheHit: false,
        idempotencyReplay: false,
      });
    }

    const snapshot = service.getSnapshot();

    expect(snapshot.latencyMs.sampleCount).toBe(5000);
    expect(snapshot.latencyMs.min).toBe(101);
    expect(snapshot.latencyMs.max).toBe(5100);
    expect(snapshot.latencyMs.p95).toBeGreaterThan(4500);
    expect(snapshot.slo.met.successRate).toBe(true);
    expect(snapshot.slo.met.p95Latency).toBe(false);
  });

  it('logs SLO summary every configured number of requests', () => {
    const service = new MetricsService(logger as never);

    for (let idx = 0; idx < 25; idx += 1) {
      service.recordValidationSuccess({
        status: 'valid',
        source: 'USPS',
        latencyMs: 10,
        cacheHit: false,
        idempotencyReplay: false,
      });
    }

    expect(logger.info).toHaveBeenCalledTimes(1);
  });
});
