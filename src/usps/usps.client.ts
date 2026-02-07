import { HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import axios, {
  AxiosError,
  AxiosHeaders,
  isAxiosError,
  type AxiosInstance,
  type AxiosRequestConfig,
  type AxiosResponse,
} from 'axios';
import { PinoLogger } from 'nestjs-pino';

import { USPS_TOKEN_KEY } from '../cache/cache.keys';
import { CacheService } from '../cache/cache.service';
import { AppException } from '../common/errors/app.exception';

import type { AddressShape, IUspsClient, UspsStandardizedResult, UspsValidateInput } from './usps.types';

interface TokenEnvelope {
  token: string;
}

interface OAuthTokenResponse {
  access_token: string;
  expires_in: number;
}

type CircuitState = 'closed' | 'open' | 'half_open';

export class SimpleCircuitBreaker {
  private state: CircuitState = 'closed';
  private failureCount = 0;
  private openedAtMs = 0;

  public constructor(
    private readonly failureThreshold: number,
    private readonly cooldownMs: number,
  ) {}

  public allowRequest(nowMs: number = Date.now()): boolean {
    if (this.state !== 'open') {
      return true;
    }

    if (nowMs - this.openedAtMs >= this.cooldownMs) {
      this.state = 'half_open';
      return true;
    }

    return false;
  }

  public onSuccess(): void {
    this.state = 'closed';
    this.failureCount = 0;
    this.openedAtMs = 0;
  }

  public onFailure(nowMs: number = Date.now()): void {
    if (this.state === 'half_open') {
      this.open(nowMs);
      return;
    }

    this.failureCount += 1;
    if (this.failureCount >= this.failureThreshold) {
      this.open(nowMs);
    }
  }

  public snapshot(): { state: CircuitState; failureCount: number } {
    return {
      state: this.state,
      failureCount: this.failureCount,
    };
  }

  private open(nowMs: number): void {
    this.state = 'open';
    this.openedAtMs = nowMs;
    this.failureCount = 0;
  }
}

@Injectable()
export class UspsClient implements IUspsClient {
  private readonly baseUrl: string;
  private readonly tokenUrl: string;
  private readonly timeoutMs: number;
  private readonly retryCount: number;
  private readonly retryBaseDelayMs: number;
  private readonly tokenBufferSeconds: number;

  private readonly oauthHttpClient: AxiosInstance;
  private readonly apiHttpClient: AxiosInstance;
  private readonly circuitBreaker: SimpleCircuitBreaker;

  public constructor(
    private readonly configService: ConfigService,
    private readonly cacheService: CacheService,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(UspsClient.name);

    this.baseUrl = this.configService.get<string>('USPS_API_BASE_URL', 'https://apis.usps.com');
    const configuredTokenUrl = this.configService.get<string>('USPS_OAUTH_TOKEN_URL');
    this.tokenUrl =
      configuredTokenUrl && configuredTokenUrl.trim().length > 0
        ? configuredTokenUrl
        : `${this.baseUrl.replace(/\/$/, '')}/oauth2/v3/token`;

    this.timeoutMs = this.configService.get<number>('USPS_HTTP_TIMEOUT_MS', 2000);
    this.retryCount = this.configService.get<number>('USPS_HTTP_RETRY_COUNT', 2);
    this.retryBaseDelayMs = this.configService.get<number>('USPS_HTTP_RETRY_BASE_DELAY_MS', 150);
    this.tokenBufferSeconds = this.configService.get<number>('USPS_TOKEN_BUFFER_SECONDS', 60);

    this.circuitBreaker = new SimpleCircuitBreaker(3, 5000);

    this.oauthHttpClient = axios.create({ timeout: this.timeoutMs });
    this.apiHttpClient = axios.create({
      baseURL: this.baseUrl,
      timeout: this.timeoutMs,
    });

    this.apiHttpClient.interceptors.request.use(async (requestConfig) => {
      const token = await this.getAccessToken();
      const headers = AxiosHeaders.from(requestConfig.headers ?? {});
      headers.set('Authorization', `Bearer ${token}`);
      requestConfig.headers = headers;
      return requestConfig;
    });
  }

  public async getAccessToken(): Promise<string> {
    const cachedToken = await this.cacheService.getJson<TokenEnvelope>(USPS_TOKEN_KEY);
    if (cachedToken?.token) {
      return cachedToken.token;
    }

    const clientId = this.configService.getOrThrow<string>('USPS_CLIENT_ID');
    const clientSecret = this.configService.getOrThrow<string>('USPS_CLIENT_SECRET');

    try {
      const response = await this.oauthHttpClient.post<OAuthTokenResponse>(
        this.tokenUrl,
        {
          grant_type: 'client_credentials',
          client_id: clientId,
          client_secret: clientSecret,
        },
        {
          headers: {
            'Content-Type': 'application/json',
          },
        },
      );

      const accessToken = response.data.access_token;
      const expiresIn = Number(response.data.expires_in ?? 300);
      const ttlSeconds = Math.max(1, expiresIn - this.tokenBufferSeconds);

      await this.cacheService.setJson<TokenEnvelope>(
        USPS_TOKEN_KEY,
        {
          token: accessToken,
        },
        ttlSeconds,
      );

      return accessToken;
    } catch (error) {
      if (error instanceof AppException) {
        throw error;
      }

      this.logger.error({ err: error }, 'Failed to acquire USPS OAuth token');
      throw this.mapToUspsException(error, this.isRetryableError(error));
    }
  }

  public async validateAddress(input: UspsValidateInput): Promise<UspsStandardizedResult> {
    if (!this.circuitBreaker.allowRequest()) {
      throw new AppException(
        HttpStatus.BAD_GATEWAY,
        'USPS_UPSTREAM_ERROR',
        'USPS upstream unavailable (circuit open)',
        { upstream: 'USPS', retryable: true, circuitOpen: true },
      );
    }

    const queryParams = this.buildQueryParams(input);

    const operation = async (): Promise<AxiosResponse<unknown>> =>
      this.apiHttpClient.get('/addresses/v3/address', {
        params: queryParams,
      });

    const response = await this.executeWithRetry(operation);

    this.logger.info('USPS address validation succeeded');
    return this.mapUspsValidationResponse(response.data);
  }

  private buildQueryParams(input: UspsValidateInput): Record<string, string> {
    const streetAddress =
      this.cleanString(input.structured?.streetAddress) ??
      this.composeStreetAddress(input) ??
      this.cleanString(input.freeform);

    const secondaryAddress =
      this.cleanString(input.structured?.secondaryAddress) ?? this.cleanString(input.parsed?.unit);
    const city = this.cleanString(input.structured?.city) ?? this.cleanString(input.parsed?.city);
    const state =
      this.uppercaseOrNull(this.cleanString(input.structured?.state)) ??
      this.uppercaseOrNull(this.cleanString(input.parsed?.state));
    const zip = this.cleanString(input.structured?.ZIPCode) ?? this.cleanString(input.parsed?.zip);
    const zip4 =
      this.cleanString(input.structured?.ZIPPlus4) ?? this.extractZipPlus4(this.cleanString(input.freeform));

    const params: Record<string, string> = {};

    if (streetAddress) {
      params.streetAddress = streetAddress;
    }

    if (secondaryAddress) {
      params.secondaryAddress = secondaryAddress;
    }

    if (city) {
      params.city = city;
    }

    if (state) {
      params.state = state;
    }

    if (zip) {
      params.ZIPCode = zip;
    }

    if (zip4) {
      params.ZIPPlus4 = zip4;
    }

    return params;
  }

  private composeStreetAddress(input: UspsValidateInput): string | null {
    const number = this.cleanString(input.parsed?.number);
    const street = this.cleanString(input.parsed?.street);

    if (number && street) {
      return `${number} ${street}`;
    }

    return street;
  }

  private async executeWithRetry<T>(
    operation: () => Promise<AxiosResponse<T>>,
  ): Promise<AxiosResponse<T>> {
    for (let attempt = 0; attempt <= this.retryCount; attempt += 1) {
      try {
        const response = await operation();
        this.circuitBreaker.onSuccess();
        return response;
      } catch (error) {
        const retryable = this.isRetryableError(error);
        this.circuitBreaker.onFailure();

        if (this.isUnauthorized(error)) {
          await this.cacheService.delete(USPS_TOKEN_KEY);
        }

        if (!retryable || attempt === this.retryCount) {
          this.logger.error({ err: error, attempt }, 'USPS call failed');
          throw this.mapToUspsException(error, retryable);
        }

        const delayMs = this.retryBaseDelayMs * 2 ** attempt;
        this.logger.warn({ attempt, delayMs }, 'Retrying USPS call');
        await this.delay(delayMs);
      }
    }

    throw new AppException(
      HttpStatus.BAD_GATEWAY,
      'USPS_UPSTREAM_ERROR',
      'USPS upstream error',
      {
        upstream: 'USPS',
        retryable: true,
      },
    );
  }

  private mapUspsValidationResponse(data: unknown): UspsStandardizedResult {
    const record = this.toRecord(data);
    const standardizedCandidate = this.resolveAddressCandidate(record);

    const streetAddress = this.extractFirstString(standardizedCandidate, [
      'streetAddress',
      'addressLine1',
      'deliveryAddress',
      'street',
      'streetName',
    ]);

    const parsedStreetAddress = this.parseStreetAddress(streetAddress);

    const standardizedAddress: AddressShape = {
      number:
        this.extractFirstString(standardizedCandidate, [
          'number',
          'streetNumber',
          'primaryNumber',
          'houseNumber',
        ]) ?? parsedStreetAddress.number,
      street:
        this.extractFirstString(standardizedCandidate, [
          'street',
          'streetName',
          'deliveryAddress',
          'addressLine1',
        ]) ?? parsedStreetAddress.street,
      unit: this.extractFirstString(standardizedCandidate, [
        'secondaryAddress',
        'unit',
        'addressLine2',
      ]),
      city: this.extractFirstString(standardizedCandidate, ['city', 'cityName']),
      state: this.uppercaseOrNull(
        this.extractFirstString(standardizedCandidate, ['state', 'stateCode']),
      ),
      zip: null,
      zip4: this.extractFirstString(standardizedCandidate, [
        'ZIPPlus4',
        'zipPlus4',
        'plus4',
        'zip4',
      ]),
    };

    const zipOrZip4 = this.extractFirstString(standardizedCandidate, [
      'ZIPCode',
      'zipCode',
      'zip',
      'postalCode',
    ]);
    if (zipOrZip4 && zipOrZip4.includes('-')) {
      const [zip, zip4] = zipOrZip4.split('-');
      standardizedAddress.zip = zip || null;
      standardizedAddress.zip4 = standardizedAddress.zip4 ?? zip4 ?? null;
    } else {
      standardizedAddress.zip = zipOrZip4;
    }

    const warnings = this.extractWarnings(record);
    const deliverable = this.detectDeliverable(record, standardizedCandidate);

    return {
      deliverable,
      standardizedAddress,
      warnings,
      raw: data,
      provider: 'USPS',
    };
  }

  private parseStreetAddress(
    value: string | null,
  ): { number: string | null; street: string | null } {
    if (!value) {
      return {
        number: null,
        street: null,
      };
    }

    const match = value.match(/^(\d+[A-Za-z-]*)\s+(.+)$/);
    if (!match) {
      return {
        number: null,
        street: value,
      };
    }

    return {
      number: match[1] ?? null,
      street: match[2] ?? null,
    };
  }

  private detectDeliverable(
    topLevel: Record<string, unknown>,
    candidate: Record<string, unknown>,
  ): boolean {
    const candidateAdditionalInfo = this.toRecord(candidate.additionalInfo);
    const topLevelAdditionalInfo = this.toRecord(topLevel.additionalInfo);

    const dpvConfirmation =
      this.extractFirstString(candidateAdditionalInfo, ['DPVConfirmation', 'dpvConfirmation']) ??
      this.extractFirstString(topLevelAdditionalInfo, ['DPVConfirmation', 'dpvConfirmation']);

    if (dpvConfirmation) {
      return ['Y', 'D', 'S'].includes(dpvConfirmation.toUpperCase());
    }

    const value =
      this.extractFirstString(candidate, ['dpvConfirmation', 'deliverability', 'matchStatus']) ??
      this.extractFirstString(topLevel, ['deliverability', 'status', 'matchStatus']);

    if (!value) {
      return false;
    }

    const normalized = value.toUpperCase();
    return ['Y', 'D', 'DELIVERABLE', 'TRUE', 'MATCHED', 'S'].includes(normalized);
  }

  private extractWarnings(record: Record<string, unknown>): string[] {
    const warningValues =
      (Array.isArray(record.warnings) ? record.warnings : null) ??
      (Array.isArray(record.messages) ? record.messages : null);

    if (!warningValues) {
      return [];
    }

    return warningValues
      .map((entry) => {
        if (typeof entry === 'string') {
          return entry;
        }

        if (entry && typeof entry === 'object') {
          const message = this.toRecord(entry).message;
          return typeof message === 'string' ? message : null;
        }

        return null;
      })
      .filter((entry): entry is string => entry !== null);
  }

  private resolveAddressCandidate(record: Record<string, unknown>): Record<string, unknown> {
    const nestedCandidates = [
      record.address,
      this.toRecord(record.result).address,
      Array.isArray(record.addresses) ? record.addresses[0] : undefined,
      record.standardizedAddress,
    ];

    for (const candidate of nestedCandidates) {
      if (candidate && typeof candidate === 'object' && !Array.isArray(candidate)) {
        return candidate as Record<string, unknown>;
      }
    }

    return record;
  }

  private extractFirstString(record: Record<string, unknown>, keys: string[]): string | null {
    for (const key of keys) {
      const value = record[key];
      if (typeof value === 'string') {
        const trimmed = value.trim();
        if (trimmed.length > 0) {
          return trimmed;
        }
      }
    }

    return null;
  }

  private extractZipPlus4(value: string | null): string | null {
    if (!value) {
      return null;
    }

    const match = value.match(/\b\d{5}-(\d{4})\b/);
    return match?.[1] ?? null;
  }

  private uppercaseOrNull(value: string | null): string | null {
    if (!value) {
      return null;
    }

    return value.toUpperCase();
  }

  private cleanString(value: unknown): string | null {
    if (typeof value !== 'string') {
      return null;
    }

    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  }

  private toRecord(value: unknown): Record<string, unknown> {
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      return value as Record<string, unknown>;
    }
    return {};
  }

  private isRetryableError(error: unknown): boolean {
    if (isAxiosError(error)) {
      if (error.code === 'ECONNABORTED') {
        return true;
      }

      const statusCode = error.response?.status;
      if (!statusCode) {
        return true;
      }

      return statusCode >= 500 || statusCode === 429;
    }

    return false;
  }

  private isUnauthorized(error: unknown): boolean {
    return isAxiosError(error) && error.response?.status === 401;
  }

  private mapToUspsException(error: unknown, retryable: boolean): AppException {
    const details: Record<string, unknown> = {
      upstream: 'USPS',
      retryable,
    };

    if (isAxiosError(error) && error.code === 'ECONNABORTED') {
      return new AppException(
        HttpStatus.BAD_GATEWAY,
        'USPS_UPSTREAM_ERROR',
        'USPS request timed out',
        details,
      );
    }

    if (error instanceof AxiosError) {
      details.status = error.response?.status;
      return new AppException(
        HttpStatus.BAD_GATEWAY,
        'USPS_UPSTREAM_ERROR',
        'USPS upstream request failed',
        details,
      );
    }

    return new AppException(
      HttpStatus.BAD_GATEWAY,
      'USPS_UPSTREAM_ERROR',
      'USPS upstream error',
      details,
    );
  }

  private async delay(milliseconds: number): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, milliseconds));
  }

  public getCircuitSnapshot(): { state: CircuitState; failureCount: number } {
    return this.circuitBreaker.snapshot();
  }

  public createApiRequestConfig(authorizationToken: string): AxiosRequestConfig {
    return {
      headers: {
        Authorization: `Bearer ${authorizationToken}`,
      },
    };
  }
}
