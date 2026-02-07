import type { CallHandler, ExecutionContext } from '@nestjs/common';
import { of, throwError, lastValueFrom } from 'rxjs';

import { AppException } from '../../common/errors/app.exception';
import { AddressMetricsInterceptor } from './address-metrics.interceptor';

describe('AddressMetricsInterceptor', () => {
  const metricsService = {
    recordValidationSuccess: jest.fn(),
    recordValidationError: jest.fn(),
  };

  const createContext = (): ExecutionContext =>
    ({
      switchToHttp: () => ({
        getRequest: () => ({ method: 'POST', url: '/validate-address' }),
      }),
    }) as unknown as ExecutionContext;

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('records successful validation metrics from response payload', async () => {
    const interceptor = new AddressMetricsInterceptor(metricsService as never);

    const callHandler: CallHandler = {
      handle: () =>
        of({
          status: 'corrected',
          source: 'CENSUS',
          cache: { hit: true },
          warnings: ['Census match is not USPS deliverability verification.', 'Idempotency replay'],
        }),
    };

    await lastValueFrom(interceptor.intercept(createContext(), callHandler));

    expect(metricsService.recordValidationSuccess).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'corrected',
        source: 'CENSUS',
        cacheHit: true,
        idempotencyReplay: true,
      }),
    );
    expect(metricsService.recordValidationError).not.toHaveBeenCalled();
  });

  it('skips success metric recording when payload shape is not validation response', async () => {
    const interceptor = new AddressMetricsInterceptor(metricsService as never);

    const callHandler: CallHandler = {
      handle: () => of({ ok: true }),
    };

    await lastValueFrom(interceptor.intercept(createContext(), callHandler));

    expect(metricsService.recordValidationSuccess).not.toHaveBeenCalled();
    expect(metricsService.recordValidationError).not.toHaveBeenCalled();
  });

  it('records error metrics and rethrows known app exceptions', async () => {
    const interceptor = new AddressMetricsInterceptor(metricsService as never);
    const appException = new AppException(429, 'RATE_LIMITED', 'Too many requests');

    const callHandler: CallHandler = {
      handle: () => throwError(() => appException),
    };

    await expect(lastValueFrom(interceptor.intercept(createContext(), callHandler))).rejects.toBe(
      appException,
    );
    expect(metricsService.recordValidationError).toHaveBeenCalledWith(
      expect.objectContaining({
        errorCode: 'RATE_LIMITED',
      }),
    );
  });

  it('falls back to UNHANDLED_ERROR when exception does not expose errorCode', async () => {
    const interceptor = new AddressMetricsInterceptor(metricsService as never);

    const callHandler: CallHandler = {
      handle: () => throwError(() => new Error('boom')),
    };

    await expect(lastValueFrom(interceptor.intercept(createContext(), callHandler))).rejects.toBeInstanceOf(
      Error,
    );
    expect(metricsService.recordValidationError).toHaveBeenCalledWith(
      expect.objectContaining({
        errorCode: 'UNHANDLED_ERROR',
      }),
    );
  });
});
