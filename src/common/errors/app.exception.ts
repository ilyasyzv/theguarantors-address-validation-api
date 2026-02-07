import { HttpException } from '@nestjs/common';

import type { ErrorCode } from './error.dto';

export class AppException extends HttpException {
  public readonly errorCode: ErrorCode;
  public readonly details?: Record<string, unknown>;
  public readonly headers?: Record<string, string>;

  public constructor(
    statusCode: number,
    errorCode: ErrorCode,
    message: string,
    details?: Record<string, unknown>,
    headers?: Record<string, string>,
  ) {
    super({ errorCode, message, details }, statusCode);
    this.errorCode = errorCode;
    this.details = details;
    this.headers = headers;
  }
}
