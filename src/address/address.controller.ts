import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  Res,
  UseInterceptors,
  UsePipes,
  ValidationPipe,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import { Request, Response } from 'express';

import { ErrorResponseDto } from '../common/errors/error.dto';
import type { RequestWithContext } from '../common/middleware/request-id.middleware';

import { ValidateAddressRequestDto } from './dto/validate-address.request.dto';
import { ValidateAddressResponseDto } from './dto/validate-address.response.dto';
import { AddressMetricsInterceptor } from './interceptors/address-metrics.interceptor';
import { AddressService } from './services/address.service';

@ApiTags('address')
@Controller()
export class AddressController {
  public constructor(private readonly addressService: AddressService) {}

  @Post('/validate-address')
  @HttpCode(HttpStatus.OK)
  @UseInterceptors(AddressMetricsInterceptor)
  @UsePipes(
    new ValidationPipe({
      whitelist: true,
      forbidUnknownValues: true,
      transform: true,
    }),
  )
  @ApiOperation({ summary: 'Validate and standardize a US address' })
  @ApiHeader({ name: 'X-Client-Id', required: false, description: 'Optional logical client identifier' })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: false,
    description: 'Optional key for replay-safe retries',
  })
  @ApiHeader({
    name: 'X-Request-Id',
    required: false,
    description: 'Optional request correlation ID (UUID). Generated when omitted.',
  })
  @ApiBody({ type: ValidateAddressRequestDto })
  @ApiOkResponse({
    type: ValidateAddressResponseDto,
    description: 'Validation response with provider-standardized address',
    content: {
      'application/json': {
        examples: {
          valid: {
            summary: 'Deliverable and already normalized',
            value: {
              requestId: '2b6f9684-a1e3-49f4-b4ec-d165e1ce13e1',
              status: 'valid',
              normalizedInput: '123 Main St, New York, NY 10001',
              parsed: {
                street: 'Main St',
                number: '123',
                unit: null,
                city: 'NEW YORK',
                state: 'NY',
                zip: '10001',
              },
              standardizedAddress: {
                street: 'MAIN ST',
                number: '123',
                unit: null,
                city: 'NEW YORK',
                state: 'NY',
                zip: '10001',
                zip4: null,
              },
              corrections: [],
              warnings: [],
              confidence: 0.98,
              source: 'USPS',
              cache: {
                hit: false,
                key: 'addr:v1:a0...',
                ttlSeconds: 604800,
              },
            },
          },
          corrected: {
            summary: 'Deliverable with meaningful corrections',
            value: {
              requestId: '2b6f9684-a1e3-49f4-b4ec-d165e1ce13e1',
              status: 'corrected',
              normalizedInput: '123 Mian St Apt 5, New York, NY 10001',
              parsed: {
                street: 'Mian St',
                number: '123',
                unit: 'UNIT 5',
                city: 'NEW YORK',
                state: 'NY',
                zip: '10001',
              },
              standardizedAddress: {
                street: 'MAIN ST',
                number: '123',
                unit: 'APT 5',
                city: 'NEW YORK',
                state: 'NY',
                zip: '10001',
                zip4: '1234',
              },
              corrections: ['Standardized street', 'Standardized unit', 'Added ZIP+4'],
              warnings: ['Input appears partially ambiguous'],
              confidence: 0.9,
              source: 'USPS',
              cache: {
                hit: false,
                key: 'addr:v1:b0...',
                ttlSeconds: 604700,
              },
            },
          },
          unverifiable: {
            summary: 'Insufficient or ambiguous input',
            value: {
              requestId: '2b6f9684-a1e3-49f4-b4ec-d165e1ce13e1',
              status: 'unverifiable',
              normalizedInput: 'Main St, NY',
              parsed: {
                street: 'Main St',
                number: null,
                unit: null,
                city: null,
                state: 'NY',
                zip: null,
              },
              standardizedAddress: {
                street: null,
                number: null,
                unit: null,
                city: null,
                state: 'NY',
                zip: null,
                zip4: null,
              },
              corrections: [],
              warnings: [
                'Street number could not be confidently parsed',
                'ZIP code missing or unrecognized',
                'USPS could not confirm deliverability',
              ],
              confidence: 0.25,
              source: 'USPS',
              cache: {
                hit: false,
                key: 'addr:v1:c0...',
                ttlSeconds: 3600,
              },
            },
          },
          censusMatched: {
            summary: 'Census fallback match (local DX mode)',
            value: {
              requestId: '2b6f9684-a1e3-49f4-b4ec-d165e1ce13e1',
              status: 'valid',
              normalizedInput: '1600 Pennsylvania Ave NW, Washington, DC 20500',
              parsed: {
                street: 'Pennsylvania Ave NW',
                number: '1600',
                unit: null,
                city: 'WASHINGTON',
                state: 'DC',
                zip: '20500',
              },
              standardizedAddress: {
                street: 'PENNSYLVANIA AVE NW',
                number: '1600',
                unit: null,
                city: 'WASHINGTON',
                state: 'DC',
                zip: '20500',
                zip4: null,
              },
              corrections: [],
              warnings: ['Census match is not USPS deliverability verification.'],
              confidence: 0.88,
              source: 'CENSUS',
              cache: {
                hit: false,
                key: 'addr:v1:d0...',
                ttlSeconds: 604800,
              },
            },
          },
        },
      },
    },
  })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: 'Input validation error',
    content: {
      'application/json': {
        example: {
          errorCode: 'VALIDATION_ERROR',
          message: 'Request validation failed',
          details: {
            validation: ['address should not be empty'],
          },
          requestId: '2b6f9684-a1e3-49f4-b4ec-d165e1ce13e1',
          timestamp: '2026-02-06T15:40:10.019Z',
        },
      },
    },
  })
  @ApiTooManyRequestsResponse({
    type: ErrorResponseDto,
    description: 'Rate limit exceeded',
    content: {
      'application/json': {
        example: {
          errorCode: 'RATE_LIMITED',
          message: 'API per-IP rate limit exceeded',
          details: { scope: 'api-ip' },
          requestId: '2b6f9684-a1e3-49f4-b4ec-d165e1ce13e1',
          timestamp: '2026-02-06T15:40:10.019Z',
        },
      },
    },
  })
  @ApiResponse({
    status: 502,
    type: ErrorResponseDto,
    description: 'USPS upstream error',
    content: {
      'application/json': {
        example: {
          errorCode: 'USPS_UPSTREAM_ERROR',
          message: 'USPS request timed out',
          details: { upstream: 'USPS', retryable: true },
          requestId: '2b6f9684-a1e3-49f4-b4ec-d165e1ce13e1',
          timestamp: '2026-02-06T15:40:10.019Z',
        },
      },
    },
  })
  @ApiResponse({
    status: 503,
    type: ErrorResponseDto,
    description: 'Dependency unavailable or busy',
    content: {
      'application/json': {
        examples: {
          unavailable: {
            value: {
              errorCode: 'DEPENDENCY_UNAVAILABLE',
              message: 'Redis dependency unavailable',
              requestId: '2b6f9684-a1e3-49f4-b4ec-d165e1ce13e1',
              timestamp: '2026-02-06T15:40:10.019Z',
            },
          },
          busy: {
            value: {
              errorCode: 'DEPENDENCY_BUSY',
              message: 'Address validation in progress, please retry.',
              requestId: '2b6f9684-a1e3-49f4-b4ec-d165e1ce13e1',
              timestamp: '2026-02-06T15:40:10.019Z',
            },
          },
        },
      },
    },
  })
  public async validateAddress(
    @Body() request: ValidateAddressRequestDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<ValidateAddressResponseDto> {
    const requestWithContext = req as RequestWithContext;
    const requestId = requestWithContext.requestId;

    const ip = this.resolveIp(req);
    const clientIdHeader = req.header('X-Client-Id') ?? undefined;
    const idempotencyHeader = req.header('Idempotency-Key') ?? undefined;

    const result = await this.addressService.validateAddress(request, {
      requestId,
      ip,
      clientId: clientIdHeader,
      idempotencyKey: idempotencyHeader,
    });

    if (result.rateLimitHeaders) {
      for (const [header, value] of Object.entries(result.rateLimitHeaders)) {
        res.setHeader(header, value);
      }
    }

    res.setHeader('X-Request-Id', requestId);

    return result.body;
  }

  private resolveIp(req: Request): string {
    const forwardedFor = req.header('x-forwarded-for');
    if (forwardedFor) {
      return forwardedFor.split(',')[0]?.trim() ?? 'unknown-ip';
    }

    return req.ip ?? req.socket.remoteAddress ?? 'unknown-ip';
  }
}
