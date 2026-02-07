import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export type ErrorCode =
  | 'VALIDATION_ERROR'
  | 'RATE_LIMITED'
  | 'USPS_UPSTREAM_ERROR'
  | 'DEPENDENCY_UNAVAILABLE'
  | 'DEPENDENCY_BUSY';

export class ErrorResponseDto {
  @ApiProperty({
    enum: [
      'VALIDATION_ERROR',
      'RATE_LIMITED',
      'USPS_UPSTREAM_ERROR',
      'DEPENDENCY_UNAVAILABLE',
      'DEPENDENCY_BUSY',
    ],
  })
  errorCode!: ErrorCode;

  @ApiProperty({ example: 'Rate limit exceeded' })
  message!: string;

  @ApiPropertyOptional({
    example: {
      upstream: 'USPS',
      retryable: true,
    },
  })
  details?: Record<string, unknown>;

  @ApiProperty({ example: '2b6f9684-a1e3-49f4-b4ec-d165e1ce13e1' })
  requestId!: string;

  @ApiProperty({ example: '2026-02-06T15:40:10.019Z' })
  timestamp!: string;
}
