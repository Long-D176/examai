import type { NextFunction, Request, Response } from 'express';

export function apiCache(req: Request, res: Response, next: NextFunction) {
  if (/^\/api\/v1(?:\/|$)/u.test(req.path)) {
    res.setHeader('Cache-Control', 'no-store');
    res.vary('Cookie');
  }
  next();
}
