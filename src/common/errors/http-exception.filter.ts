import {
  ArgumentsHost,
  BadRequestException,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import { Response } from 'express';

import { AppException } from './app.exception';
import type { ErrorCode } from './error.dto';

interface RequestLike {
  requestId?: string;
}

@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  public catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<RequestLike>();

    const requestId = request.requestId ?? 'unknown-request-id';
    const timestamp = new Date().toISOString();

    if (exception instanceof AppException) {
      if (exception.headers) {
        for (const [key, value] of Object.entries(exception.headers)) {
          response.setHeader(key, value);
        }
      }

      response.status(exception.getStatus()).json({
        errorCode: exception.errorCode,
        message: (exception.getResponse() as { message: string }).message,
        details: exception.details,
        requestId,
        timestamp,
      });
      return;
    }

    if (exception instanceof BadRequestException) {
      const badRequestBody = exception.getResponse();
      const details =
        typeof badRequestBody === 'object'
          ? { validation: (badRequestBody as { message?: unknown }).message }
          : undefined;

      response.status(HttpStatus.BAD_REQUEST).json({
        errorCode: 'VALIDATION_ERROR' satisfies ErrorCode,
        message: 'Request validation failed',
        details,
        requestId,
        timestamp,
      });
      return;
    }

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const exceptionResponse = exception.getResponse();
      const message =
        typeof exceptionResponse === 'object'
          ? ((exceptionResponse as { message?: string }).message ?? exception.message)
          : String(exceptionResponse);

      response.status(status).json({
        errorCode: 'DEPENDENCY_UNAVAILABLE' satisfies ErrorCode,
        message,
        requestId,
        timestamp,
      });
      return;
    }

    response.status(HttpStatus.SERVICE_UNAVAILABLE).json({
      errorCode: 'DEPENDENCY_UNAVAILABLE' satisfies ErrorCode,
      message: 'An unexpected dependency error occurred',
      requestId,
      timestamp,
    });
  }
}
