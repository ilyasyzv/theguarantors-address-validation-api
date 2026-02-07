import { Injectable } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';

export interface ValidationSuccessMetric {
  status: 'valid' | 'corrected' | 'unverifiable';
  source: 'USPS' | 'CENSUS';
  latencyMs: number;
  cacheHit: boolean;
  idempotencyReplay: boolean;
}

export interface ValidationErrorMetric {
  errorCode: string;
  latencyMs: number;
}

export interface MetricsSnapshot {
  generatedAt: string;
  uptimeSeconds: number;
  counters: {
    total: number;
    success: number;
    errors: number;
    byStatus: {
      valid: number;
      corrected: number;
      unverifiable: number;
    };
    bySource: {
      USPS: number;
      CENSUS: number;
    };
    cacheHits: number;
    idempotencyReplays: number;
    errorsByCode: Record<string, number>;
  };
  latencyMs: {
    min: number;
    max: number;
    avg: number;
    p50: number;
    p95: number;
    p99: number;
    sampleCount: number;
  };
  slo: {
    successRate: number;
    errorRate: number;
    p95LatencyMs: number;
    targets: {
      minSuccessRate: number;
      maxP95LatencyMs: number;
    };
    met: {
      successRate: boolean;
      p95Latency: boolean;
    };
  };
}

@Injectable()
export class MetricsService {
  private readonly maxLatencySamples = 5000;
  private readonly sloSummaryLogEvery = 25;
  private readonly minSuccessRateTarget = 0.99;
  private readonly maxP95LatencyTargetMs = 1200;

  private readonly latencies: number[] = [];

  private total = 0;
  private success = 0;
  private errors = 0;
  private readonly byStatus = {
    valid: 0,
    corrected: 0,
    unverifiable: 0,
  };
  private readonly bySource = {
    USPS: 0,
    CENSUS: 0,
  };
  private cacheHits = 0;
  private idempotencyReplays = 0;
  private readonly errorsByCode: Record<string, number> = {};

  public constructor(private readonly logger: PinoLogger) {
    this.logger.setContext(MetricsService.name);
  }

  public recordValidationSuccess(metric: ValidationSuccessMetric): void {
    this.total += 1;
    this.success += 1;
    this.byStatus[metric.status] += 1;
    this.bySource[metric.source] += 1;

    if (metric.cacheHit) {
      this.cacheHits += 1;
    }

    if (metric.idempotencyReplay) {
      this.idempotencyReplays += 1;
    }

    this.pushLatency(metric.latencyMs);
    this.maybeLogSloSummary();
  }

  public recordValidationError(metric: ValidationErrorMetric): void {
    this.total += 1;
    this.errors += 1;
    this.errorsByCode[metric.errorCode] = (this.errorsByCode[metric.errorCode] ?? 0) + 1;

    this.pushLatency(metric.latencyMs);
    this.maybeLogSloSummary();
  }

  public getSnapshot(): MetricsSnapshot {
    const latencyStats = this.computeLatencyStats();
    const successRate = this.total === 0 ? 1 : this.success / this.total;
    const errorRate = this.total === 0 ? 0 : this.errors / this.total;

    return {
      generatedAt: new Date().toISOString(),
      uptimeSeconds: Math.floor(process.uptime()),
      counters: {
        total: this.total,
        success: this.success,
        errors: this.errors,
        byStatus: { ...this.byStatus },
        bySource: { ...this.bySource },
        cacheHits: this.cacheHits,
        idempotencyReplays: this.idempotencyReplays,
        errorsByCode: { ...this.errorsByCode },
      },
      latencyMs: latencyStats,
      slo: {
        successRate: Number(successRate.toFixed(4)),
        errorRate: Number(errorRate.toFixed(4)),
        p95LatencyMs: latencyStats.p95,
        targets: {
          minSuccessRate: this.minSuccessRateTarget,
          maxP95LatencyMs: this.maxP95LatencyTargetMs,
        },
        met: {
          successRate: successRate >= this.minSuccessRateTarget,
          p95Latency: latencyStats.p95 <= this.maxP95LatencyTargetMs,
        },
      },
    };
  }

  private pushLatency(latencyMs: number): void {
    this.latencies.push(Math.max(0, Math.round(latencyMs)));

    if (this.latencies.length > this.maxLatencySamples) {
      this.latencies.shift();
    }
  }

  private maybeLogSloSummary(): void {
    if (this.total === 0 || this.total % this.sloSummaryLogEvery !== 0) {
      return;
    }

    const snapshot = this.getSnapshot();
    this.logger.info(
      {
        total: snapshot.counters.total,
        successRate: snapshot.slo.successRate,
        errorRate: snapshot.slo.errorRate,
        p95LatencyMs: snapshot.slo.p95LatencyMs,
        targets: snapshot.slo.targets,
        met: snapshot.slo.met,
      },
      'SLO summary snapshot',
    );
  }

  private computeLatencyStats(): MetricsSnapshot['latencyMs'] {
    if (this.latencies.length === 0) {
      return {
        min: 0,
        max: 0,
        avg: 0,
        p50: 0,
        p95: 0,
        p99: 0,
        sampleCount: 0,
      };
    }

    const sorted = [...this.latencies].sort((left, right) => left - right);
    const sum = sorted.reduce((acc, value) => acc + value, 0);
    const avg = sum / sorted.length;

    return {
      min: sorted[0] ?? 0,
      max: sorted[sorted.length - 1] ?? 0,
      avg: Number(avg.toFixed(2)),
      p50: this.percentile(sorted, 0.5),
      p95: this.percentile(sorted, 0.95),
      p99: this.percentile(sorted, 0.99),
      sampleCount: sorted.length,
    };
  }

  private percentile(sortedValues: number[], quantile: number): number {
    if (sortedValues.length === 0) {
      return 0;
    }

    const index = Math.max(0, Math.ceil(sortedValues.length * quantile) - 1);
    return sortedValues[index] ?? 0;
  }
}
