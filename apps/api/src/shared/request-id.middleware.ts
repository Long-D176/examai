import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

export class RequestIdMiddleware {
  use(req: Request, res: Response, next: NextFunction) {
    const id = typeof req.headers['x-request-id'] === 'string' ? req.headers['x-request-id'] : randomUUID();
    res.locals.requestId = id;
    res.setHeader('x-request-id', id);
    next();
  }
}
