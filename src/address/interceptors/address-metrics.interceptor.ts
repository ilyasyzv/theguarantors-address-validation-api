import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Observable, catchError, tap, throwError } from 'rxjs';

import { AppException } from '../../common/errors/app.exception';
import { MetricsService } from '../../common/observability/metrics.service';
import type { ValidateAddressResponseDto } from '../dto/validate-address.response.dto';

interface SuccessPayload {
  status: 'valid' | 'corrected' | 'unverifiable';
  source: 'USPS' | 'CENSUS';
  cacheHit: boolean;
  idempotencyReplay: boolean;
}

@Injectable()
export class AddressMetricsInterceptor implements NestInterceptor {
  public constructor(private readonly metricsService: MetricsService) {}

  public intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const startedAt = Date.now();

    return next.handle().pipe(
      tap((responseBody) => {
        const payload = this.extractSuccessPayload(responseBody);
        if (!payload) {
          return;
        }

        this.metricsService.recordValidationSuccess({
          status: payload.status,
          source: payload.source,
          latencyMs: Date.now() - startedAt,
          cacheHit: payload.cacheHit,
          idempotencyReplay: payload.idempotencyReplay,
        });
      }),
      catchError((error: unknown) => {
        this.metricsService.recordValidationError({
          errorCode: this.resolveErrorCode(error),
          latencyMs: Date.now() - startedAt,
        });
        return throwError(() => error);
      }),
    );
  }

  private extractSuccessPayload(responseBody: unknown): SuccessPayload | null {
    if (!responseBody || typeof responseBody !== 'object') {
      return null;
    }

    const typedBody = responseBody as Partial<ValidateAddressResponseDto>;
    if (
      (typedBody.status !== 'valid' &&
        typedBody.status !== 'corrected' &&
        typedBody.status !== 'unverifiable') ||
      (typedBody.source !== 'USPS' && typedBody.source !== 'CENSUS')
    ) {
      return null;
    }

    const cacheHit = typedBody.cache?.hit === true;
    const idempotencyReplay =
      Array.isArray(typedBody.warnings) && typedBody.warnings.includes('Idempotency replay');

    return {
      status: typedBody.status,
      source: typedBody.source,
      cacheHit,
      idempotencyReplay,
    };
  }

  private resolveErrorCode(error: unknown): string {
    if (error instanceof AppException) {
      return error.errorCode;
    }

    if (error && typeof error === 'object' && 'errorCode' in error) {
      const errorCode = (error as { errorCode: unknown }).errorCode;
      if (typeof errorCode === 'string' && errorCode.length > 0) {
        return errorCode;
      }
    }

    return 'UNHANDLED_ERROR';
  }
}
