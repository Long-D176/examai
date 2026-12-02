import { randomUUID } from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import type { NextFunction, Request, Response } from 'express';

const requestContext = new AsyncLocalStorage<string>();
export const currentRequestId = () => requestContext.getStore();

export class RequestIdMiddleware {
  use(req: Request, res: Response, next: NextFunction) {
    const supplied = req.headers['x-request-id'];
    const id = typeof supplied === 'string' && /^[a-zA-Z0-9_.:-]{1,128}$/u.test(supplied) ? supplied : randomUUID();
    res.locals.requestId = id;
    res.setHeader('x-request-id', id);
    requestContext.run(id, next);
  }
}
