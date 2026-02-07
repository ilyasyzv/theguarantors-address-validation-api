import { HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import axios, { isAxiosError, type AxiosInstance } from 'axios';
import { PinoLogger } from 'nestjs-pino';

import { AppException } from '../common/errors/app.exception';

import type {
  CensusAddressComponents,
  CensusAddressMatch,
  CensusGeocoderResponse,
  CensusStandardizedResult,
  CensusValidateInput,
  ICensusClient,
} from './census.types';

@Injectable()
export class CensusClient implements ICensusClient {
  private readonly benchmark: string;
  private readonly httpClient: AxiosInstance;

  public constructor(
    configService: ConfigService,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(CensusClient.name);

    this.benchmark = configService.get<string>('CENSUS_BENCHMARK', 'Public_AR_Current');
    const baseUrl = configService.get<string>(
      'CENSUS_API_BASE_URL',
      'https://geocoding.geo.census.gov',
    );
    const timeoutMs = configService.get<number>('CENSUS_HTTP_TIMEOUT_MS', 2000);

    this.httpClient = axios.create({
      baseURL: baseUrl,
      timeout: timeoutMs,
    });
  }

  public async validateAddress(input: CensusValidateInput): Promise<CensusStandardizedResult> {
    try {
      const response = await this.httpClient.get<CensusGeocoderResponse>(
        '/geocoder/locations/onelineaddress',
        {
          params: {
            address: input.freeform,
            benchmark: this.benchmark,
            format: 'json',
          },
        },
      );

      this.logger.info('Census geocoder lookup succeeded');
      return this.mapResponse(response.data);
    } catch (error) {
      this.logger.error({ err: error }, 'Census geocoder request failed');
      throw this.mapToUpstreamException(error);
    }
  }

  private mapResponse(data: CensusGeocoderResponse): CensusStandardizedResult {
    const matches = Array.isArray(data.result?.addressMatches)
      ? data.result.addressMatches
      : [];

    if (matches.length === 0) {
      return {
        deliverable: false,
        standardizedAddress: {
          number: null,
          street: null,
          unit: null,
          city: null,
          state: null,
          zip: null,
          zip4: null,
        },
        warnings: ['No match found'],
        raw: data,
        provider: 'CENSUS',
      };
    }

    const warnings: string[] = [];
    if (matches.length > 1) {
      warnings.push('Multiple matches found; first returned');
    }

    const firstMatch = matches[0] as CensusAddressMatch;
    const components = firstMatch.addressComponents ?? ({} as CensusAddressComponents);
    const matchedAddress = this.cleanString(firstMatch.matchedAddress);

    const number =
      this.cleanString(components.houseNumber) ?? this.cleanString(components.fromAddress);
    const street = this.resolveStreet(components, matchedAddress, number);

    const zipValue = this.cleanString(components.zip);
    const zip4FromZip = this.extractZip4(zipValue);
    const zip4FromMatched = this.extractZip4(matchedAddress);

    return {
      deliverable: true,
      standardizedAddress: {
        number,
        street,
        unit: null,
        city: this.cleanString(components.city),
        state: this.uppercaseOrNull(this.cleanString(components.state)),
        zip: this.extractZip(zipValue),
        zip4: zip4FromZip ?? zip4FromMatched,
      },
      warnings,
      raw: data,
      provider: 'CENSUS',
    };
  }

  private resolveStreet(
    components: CensusAddressComponents,
    matchedAddress: string | null,
    number: string | null,
  ): string | null {
    const fromComponents = [
      components.preQualifier,
      components.preDirection,
      components.preType,
      components.streetName,
      components.suffixType,
      components.suffixDirection,
      components.suffixQualifier,
    ]
      .map((value) => this.cleanString(value))
      .filter((value): value is string => value !== null)
      .join(' ')
      .trim();

    if (fromComponents.length > 0) {
      return fromComponents;
    }

    if (!matchedAddress) {
      return null;
    }

    const beforeComma = matchedAddress.split(',')[0]?.trim() ?? '';
    if (beforeComma.length === 0) {
      return null;
    }

    if (number && beforeComma.toUpperCase().startsWith(number.toUpperCase())) {
      return beforeComma.slice(number.length).trim() || null;
    }

    return beforeComma;
  }

  private extractZip(value: string | null): string | null {
    if (!value) {
      return null;
    }

    const match = value.match(/^(\d{5})/);
    return match?.[1] ?? null;
  }

  private extractZip4(value: string | null): string | null {
    if (!value) {
      return null;
    }

    const match = value.match(/\b\d{5}-(\d{4})\b/);
    return match?.[1] ?? null;
  }

  private cleanString(value: unknown): string | null {
    if (typeof value !== 'string') {
      return null;
    }

    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  }

  private uppercaseOrNull(value: string | null): string | null {
    return value ? value.toUpperCase() : null;
  }

  private mapToUpstreamException(error: unknown): AppException {
    const retryable = this.isRetryableError(error);
    const details: Record<string, unknown> = {
      upstream: 'CENSUS',
      retryable,
    };

    if (isAxiosError(error) && error.code === 'ECONNABORTED') {
      return new AppException(
        HttpStatus.BAD_GATEWAY,
        'USPS_UPSTREAM_ERROR',
        'Census request timed out',
        details,
      );
    }

    if (isAxiosError(error)) {
      details.status = error.response?.status;
      return new AppException(
        HttpStatus.BAD_GATEWAY,
        'USPS_UPSTREAM_ERROR',
        'Census upstream request failed',
        details,
      );
    }

    return new AppException(
      HttpStatus.BAD_GATEWAY,
      'USPS_UPSTREAM_ERROR',
      'Census upstream error',
      details,
    );
  }

  private isRetryableError(error: unknown): boolean {
    if (!isAxiosError(error)) {
      return false;
    }

    if (error.code === 'ECONNABORTED') {
      return true;
    }

    const statusCode = error.response?.status;
    if (!statusCode) {
      return true;
    }

    return statusCode >= 500 || statusCode === 429;
  }
}
