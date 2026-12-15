import type { NextFunction, Request, Response } from 'express';

function parseAllowedOrigins(rawOrigin: string): string[] {
  return rawOrigin
    .split(',')
    .map((origin) => origin.trim())
    .filter((origin) => origin.length > 0);
}

export function createCorsMiddleware(rawAllowedOrigin: string) {
  const allowedOrigins = parseAllowedOrigins(rawAllowedOrigin);
  const allowAll = allowedOrigins.includes('*');

  return function corsMiddleware(req: Request, res: Response, next: NextFunction): void {
    const requestOrigin = req.header('origin');

    if (allowAll) {
      res.setHeader('access-control-allow-origin', '*');
    } else if (requestOrigin && allowedOrigins.includes(requestOrigin)) {
      res.setHeader('access-control-allow-origin', requestOrigin);
      res.setHeader('vary', 'Origin');
    }

    res.setHeader('access-control-allow-methods', 'GET,POST,PATCH,DELETE,OPTIONS');
    res.setHeader(
      'access-control-allow-headers',
      'Authorization,Content-Type,X-Request-Id',
    );
    res.setHeader('access-control-expose-headers', 'X-Request-Id,Content-Disposition');

    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }

    next();
  };
}
