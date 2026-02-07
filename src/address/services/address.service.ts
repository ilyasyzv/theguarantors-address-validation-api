import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PinoLogger } from 'nestjs-pino';

import {
  ADDRESS_CACHE_SCHEMA_VERSION,
  addressCacheKey,
  addressLockKey,
} from '../../cache/cache.keys';
import { CacheService } from '../../cache/cache.service';
import { IdempotencyService } from '../../cache/idempotency.service';
import { LockService } from '../../cache/lock.service';
import { CENSUS_CLIENT, type ICensusClient } from '../../census/census.types';
import { AppException } from '../../common/errors/app.exception';
import type { RateLimitHeaders } from '../../rate-limit/rate-limiter.service';
import { RateLimiterService } from '../../rate-limit/rate-limiter.service';
import { USPS_CLIENT } from '../../usps/usps.types';
import type { IUspsClient } from '../../usps/usps.types';
import { ValidateAddressRequestDto } from '../dto/validate-address.request.dto';
import { ValidateAddressResponseDto } from '../dto/validate-address.response.dto';
import type {
  AddressValidationInput,
  AddressValidationResult,
  StructuredAddressInput,
} from '../providers/address-validation.provider';

import { NormalizationService } from './normalization.service';
import { ParsingService } from './parsing.service';
import { StatusDerivationService } from './status-derivation.service';

interface RequestContext {
  requestId: string;
  ip: string;
  clientId?: string;
  idempotencyKey?: string;
}

interface CachedAddressEnvelope {
  schemaVersion: string;
  result: ValidateAddressResponseDto;
}

export interface ValidateAddressResult {
  body: ValidateAddressResponseDto;
  rateLimitHeaders?: RateLimitHeaders;
}

@Injectable()
export class AddressService {
  private readonly validCacheTtlSeconds: number;
  private readonly unverifiableCacheTtlSeconds: number;
  private readonly addressProvider: 'usps' | 'census' | 'auto';
  private readonly uspsConfigured: boolean;

  public constructor(
    private readonly normalizationService: NormalizationService,
    private readonly parsingService: ParsingService,
    private readonly statusDerivationService: StatusDerivationService,
    private readonly cacheService: CacheService,
    private readonly idempotencyService: IdempotencyService,
    private readonly lockService: LockService,
    private readonly rateLimiterService: RateLimiterService,
    @Inject(USPS_CLIENT) private readonly uspsClient: IUspsClient,
    @Inject(CENSUS_CLIENT) private readonly censusClient: ICensusClient,
    configService: ConfigService,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(AddressService.name);

    this.validCacheTtlSeconds = configService.get<number>('CACHE_TTL_VALID_SECONDS', 604800);
    this.unverifiableCacheTtlSeconds = configService.get<number>('CACHE_TTL_UNVERIFIABLE_SECONDS', 3600);
    this.addressProvider = configService.get<'usps' | 'census' | 'auto'>('ADDRESS_PROVIDER', 'auto');

    const uspsClientId = configService.get<string>('USPS_CLIENT_ID', '').trim();
    const uspsClientSecret = configService.get<string>('USPS_CLIENT_SECRET', '').trim();
    this.uspsConfigured = uspsClientId.length > 0 && uspsClientSecret.length > 0;
  }

  public async validateAddress(
    payload: ValidateAddressRequestDto,
    context: RequestContext,
  ): Promise<ValidateAddressResult> {
    const normalizedInput = this.normalizationService.normalize(payload.address);
    const parseResult = this.parsingService.parse(normalizedInput);

    const clientIdentity = context.clientId ?? context.ip;

    if (context.idempotencyKey) {
      const replayKey = this.idempotencyService.buildKey(clientIdentity, context.idempotencyKey);
      const replay = await this.idempotencyService.getReplay<ValidateAddressResponseDto>(replayKey);
      if (replay) {
        this.logger.info({ replayKey }, 'Idempotency replay hit');
        return {
          body: {
            ...replay.data,
            requestId: context.requestId,
            warnings: Array.from(new Set([...replay.data.warnings, 'Idempotency replay'])),
            cache: {
              hit: true,
              key: replayKey,
              ttlSeconds: replay.ttlSeconds,
            },
          },
        };
      }
    }

    const cacheKey = addressCacheKey(normalizedInput);
    const cached = await this.cacheService.getJson<CachedAddressEnvelope>(cacheKey);

    if (cached?.schemaVersion === ADDRESS_CACHE_SCHEMA_VERSION) {
      const ttlSeconds = await this.cacheService.ttl(cacheKey);
      const cachedResponse: ValidateAddressResponseDto = {
        ...cached.result,
        requestId: context.requestId,
        cache: {
          hit: true,
          key: cacheKey,
          ttlSeconds,
        },
      };
      await this.storeIdempotencyReplay(clientIdentity, context.idempotencyKey, cachedResponse);
      this.logger.info({ cacheKey }, 'Address cache hit');
      return {
        body: cachedResponse,
      };
    }

    this.logger.info({ cacheKey }, 'Address cache miss');

    const rateLimitHeaders = await this.rateLimiterService.consumeApiLimiters(context.ip, context.clientId);

    const lockKey = addressLockKey(normalizedInput);
    const acquiredLock = await this.lockService.acquire(lockKey);

    if (!acquiredLock) {
      const polled = await this.lockService.waitForCacheValue<CachedAddressEnvelope>(cacheKey);
      if (polled?.schemaVersion === ADDRESS_CACHE_SCHEMA_VERSION) {
        const ttlSeconds = await this.cacheService.ttl(cacheKey);
        const polledResponse: ValidateAddressResponseDto = {
          ...polled.result,
          requestId: context.requestId,
          cache: {
            hit: true,
            key: cacheKey,
            ttlSeconds,
          },
        };
        await this.storeIdempotencyReplay(clientIdentity, context.idempotencyKey, polledResponse);
        this.logger.info({ cacheKey }, 'Address cache became available during polling');
        return {
          body: polledResponse,
          rateLimitHeaders,
        };
      }

      throw new AppException(
        HttpStatus.SERVICE_UNAVAILABLE,
        'DEPENDENCY_BUSY',
        'Address validation in progress, please retry.',
        undefined,
        {
          'Retry-After': '1',
        },
      );
    }

    try {
      const providerInput = this.buildProviderInput(normalizedInput, parseResult.parsed);
      const verificationResult = await this.validateWithSelectedProvider(providerInput, context.ip);

      const statusResult = this.statusDerivationService.derive({
        normalizedInput,
        parsed: parseResult.parsed,
        parseWarnings: parseResult.warnings,
        verificationResult,
      });

      const responseBody: ValidateAddressResponseDto = {
        requestId: context.requestId,
        status: statusResult.status,
        normalizedInput,
        parsed: parseResult.parsed,
        standardizedAddress: statusResult.standardizedAddress,
        corrections: statusResult.corrections,
        warnings: statusResult.warnings,
        confidence: statusResult.confidence,
        source: verificationResult.provider,
        cache: {
          hit: false,
          key: cacheKey,
          ttlSeconds: 0,
        },
      };

      const ttlSeconds =
        statusResult.status === 'unverifiable'
          ? this.unverifiableCacheTtlSeconds
          : this.validCacheTtlSeconds;

      await this.cacheService.setJson<CachedAddressEnvelope>(
        cacheKey,
        {
          schemaVersion: ADDRESS_CACHE_SCHEMA_VERSION,
          result: responseBody,
        },
        ttlSeconds,
      );

      responseBody.cache.ttlSeconds = await this.cacheService.ttl(cacheKey);

      await this.storeIdempotencyReplay(clientIdentity, context.idempotencyKey, responseBody);

      this.logger.info(
        { cacheKey, status: statusResult.status, source: verificationResult.provider },
        'Address validation completed',
      );

      return {
        body: responseBody,
        rateLimitHeaders,
      };
    } catch (error) {
      if (error instanceof AppException) {
        throw error;
      }

      this.logger.error({ err: error }, 'Address orchestration failed unexpectedly');
      throw new AppException(
        HttpStatus.SERVICE_UNAVAILABLE,
        'DEPENDENCY_UNAVAILABLE',
        'Required dependency unavailable',
      );
    } finally {
      await this.lockService.release(lockKey);
    }
  }

  private buildProviderInput(
    normalizedInput: string,
    parsed: ValidateAddressResponseDto['parsed'],
  ): AddressValidationInput {
    const zipPlus4 = this.extractZipPlus4(normalizedInput);

    const structured: StructuredAddressInput = {
      streetAddress: parsed.number && parsed.street ? `${parsed.number} ${parsed.street}` : parsed.street,
      secondaryAddress: parsed.unit,
      city: parsed.city,
      state: parsed.state,
      ZIPCode: parsed.zip,
      ZIPPlus4: zipPlus4,
    };

    return {
      freeform: normalizedInput,
      parsed,
      structured,
    };
  }

  private extractZipPlus4(value: string): string | null {
    const match = value.match(/\b\d{5}-(\d{4})\b/);
    return match?.[1] ?? null;
  }

  private async validateWithSelectedProvider(
    input: AddressValidationInput,
    ip: string,
  ): Promise<AddressValidationResult> {
    if (this.addressProvider === 'census') {
      await this.rateLimiterService.consumeUpstreamLimiters(ip, 'census');
      return this.censusClient.validateAddress(input);
    }

    if (this.addressProvider === 'usps') {
      await this.rateLimiterService.consumeUpstreamLimiters(ip, 'usps');
      return this.uspsClient.validateAddress(input);
    }

    if (!this.uspsConfigured) {
      this.logger.warn('USPS credentials missing; using Census fallback in auto mode');
      await this.rateLimiterService.consumeUpstreamLimiters(ip, 'census');
      return this.censusClient.validateAddress(input);
    }

    try {
      await this.rateLimiterService.consumeUpstreamLimiters(ip, 'usps');
      return await this.uspsClient.validateAddress(input);
    } catch (error) {
      if (!this.shouldFallbackToCensus(error)) {
        throw error;
      }

      this.logger.warn({ err: error }, 'USPS unavailable; falling back to Census provider');
      await this.rateLimiterService.consumeUpstreamLimiters(ip, 'census');
      return this.censusClient.validateAddress(input);
    }
  }

  private shouldFallbackToCensus(error: unknown): boolean {
    if (!(error instanceof AppException)) {
      return false;
    }

    return error.errorCode === 'USPS_UPSTREAM_ERROR';
  }

  private async storeIdempotencyReplay(
    clientIdentity: string,
    idempotencyKey: string | undefined,
    responseBody: ValidateAddressResponseDto,
  ): Promise<void> {
    if (!idempotencyKey) {
      return;
    }

    const replayKey = this.idempotencyService.buildKey(clientIdentity, idempotencyKey);
    await this.idempotencyService.store(replayKey, responseBody);
  }
}
