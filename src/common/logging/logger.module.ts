import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { LoggerModule as PinoLoggerModule } from 'nestjs-pino';
import { randomUUID } from 'node:crypto';
import type { IncomingMessage } from 'node:http';

interface RequestWithRequestId {
  requestId?: string;
  id?: unknown;
  headers?: IncomingMessage['headers'];
}

@Global()
@Module({
  imports: [
    PinoLoggerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => {
        const nodeEnv = configService.get<string>('NODE_ENV', 'development');
        return {
          pinoHttp: {
            level: nodeEnv === 'production' ? 'info' : 'debug',
            genReqId: (req: IncomingMessage) => {
              const requestWithContext = req as RequestWithRequestId;
              const headerValue = req.headers?.['x-request-id'];
              if (typeof headerValue === 'string' && headerValue.trim().length > 0) {
                return headerValue.trim();
              }
              const fallbackId =
                typeof requestWithContext.id === 'string' ||
                typeof requestWithContext.id === 'number'
                  ? String(requestWithContext.id)
                  : undefined;
              return (
                requestWithContext.requestId ??
                fallbackId ??
                randomUUID()
              );
            },
            customProps: (req: IncomingMessage) => {
              const requestWithContext = req as RequestWithRequestId;
              const fallbackId =
                typeof requestWithContext.id === 'string' ||
                typeof requestWithContext.id === 'number'
                  ? String(requestWithContext.id)
                  : undefined;
              return {
                requestId: requestWithContext.requestId ?? fallbackId,
              };
            },
            redact: {
              paths: [
                'req.headers.authorization',
                'req.headers["x-api-key"]',
                'req.headers["x-client-secret"]',
              ],
              remove: true,
            },
          },
        };
      },
    }),
  ],
  exports: [PinoLoggerModule],
})
export class LoggerModule {}
