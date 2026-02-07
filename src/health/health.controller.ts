import { Controller, Get } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';

import { MetricsService, type MetricsSnapshot } from '../common/observability/metrics.service';
import { HealthService, type HealthResponse } from './health.service';

@ApiTags('health')
@Controller()
export class HealthController {
  public constructor(
    private readonly healthService: HealthService,
    private readonly metricsService: MetricsService,
  ) {}

  @Get('/health')
  @ApiOperation({ summary: 'Dependency-aware health endpoint' })
  @ApiOkResponse({
    schema: {
      example: {
        status: 'ok',
        uptimeSeconds: 153,
        version: '1.0.0',
        redis: 'up',
      },
    },
  })
  public async getHealth(): Promise<HealthResponse> {
    return this.healthService.getHealth();
  }

  @Get('/internal/metrics')
  @ApiOperation({ summary: 'Internal in-memory metrics snapshot' })
  @ApiOkResponse({
    schema: {
      example: {
        generatedAt: '2026-02-06T10:45:20.123Z',
        uptimeSeconds: 452,
        counters: {
          total: 120,
          success: 118,
          errors: 2,
          byStatus: { valid: 63, corrected: 41, unverifiable: 14 },
          bySource: { USPS: 55, CENSUS: 63 },
          cacheHits: 40,
          idempotencyReplays: 7,
          errorsByCode: {
            RATE_LIMITED: 1,
            USPS_UPSTREAM_ERROR: 1,
          },
        },
        latencyMs: {
          min: 8,
          max: 1680,
          avg: 112.51,
          p50: 45,
          p95: 770,
          p99: 1290,
          sampleCount: 120,
        },
        slo: {
          successRate: 0.9833,
          errorRate: 0.0167,
          p95LatencyMs: 770,
          targets: {
            minSuccessRate: 0.99,
            maxP95LatencyMs: 1200,
          },
          met: {
            successRate: false,
            p95Latency: true,
          },
        },
      },
    },
  })
  public getInternalMetrics(): MetricsSnapshot {
    return this.metricsService.getSnapshot();
  }
}
