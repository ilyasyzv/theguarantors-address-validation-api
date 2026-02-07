import { Injectable, type NestMiddleware } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

export interface RequestWithContext extends Request {
  requestId: string;
}

@Injectable()
export class RequestIdMiddleware implements NestMiddleware {
  public use(req: Request, res: Response, next: NextFunction): void {
    const incoming = req.header('X-Request-Id');
    const requestId = incoming && incoming.trim().length > 0 ? incoming.trim() : randomUUID();

    const requestWithContext = req as RequestWithContext & { id?: string };
    requestWithContext.requestId = requestId;
    requestWithContext.id = requestId;

    res.setHeader('X-Request-Id', requestId);
    next();
  }
}
