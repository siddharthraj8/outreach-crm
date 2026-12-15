import type { Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { randomUUID } from 'node:crypto';
import { ZodError } from 'zod';
import { AppError, type ErrorCode, type ErrorStatusCode } from '../lib/errors.js';
import type { Logger } from '../lib/logger.js';
import type { AppVariables } from './requestContext.js';

interface ErrorBody {
  error: {
    code: ErrorCode;
    message: string;
    requestId: string;
  };
}

function getRequestId(c: Context<{ Variables: AppVariables }>): string {
  const existing = c.get('requestId');
  if (typeof existing === 'string' && existing.length > 0) {
    return existing;
  }
  const generated = randomUUID();
  c.header('x-request-id', generated);
  return generated;
}

function mapHttpStatusToError(status: number): { statusCode: ErrorStatusCode; code: ErrorCode } {
  switch (status) {
    case 400:
      return { statusCode: 400, code: 'VALIDATION_ERROR' };
    case 401:
      return { statusCode: 401, code: 'UNAUTHENTICATED' };
    case 404:
      return { statusCode: 404, code: 'NOT_FOUND' };
    case 409:
      return { statusCode: 409, code: 'CONFLICT' };
    case 422:
      return { statusCode: 422, code: 'BUSINESS_RULE_VIOLATION' };
    case 429:
      return { statusCode: 429, code: 'RATE_LIMITED' };
    default:
      return { statusCode: 500, code: 'INTERNAL_ERROR' };
  }
}

export function createErrorHandler(logger: Logger) {
  return function errorHandler(
    err: Error,
    c: Context<{ Variables: AppVariables }>,
  ): Response {
    const requestId = getRequestId(c);

    if (err instanceof AppError) {
      const body: ErrorBody = {
        error: {
          code: err.code,
          message: err.message,
          requestId,
        },
      };
      return c.json(body, err.statusCode);
    }

    if (err instanceof ZodError) {
      const message = err.issues
        .map((issue) => `${issue.path.join('.') || 'body'}: ${issue.message}`)
        .join('; ');
      const body: ErrorBody = {
        error: {
          code: 'VALIDATION_ERROR',
          message,
          requestId,
        },
      };
      return c.json(body, 400);
    }

    if (err instanceof HTTPException) {
      const mapped = mapHttpStatusToError(err.status);
      const body: ErrorBody = {
        error: {
          code: mapped.code,
          message: err.message || 'Request failed',
          requestId,
        },
      };
      return c.json(body, mapped.statusCode);
    }

    logger.error('unhandled_error', {
      requestId,
      name: err.name,
      message: err.message,
    });

    const body: ErrorBody = {
      error: {
        code: 'INTERNAL_ERROR',
        message: 'Internal server error',
        requestId,
      },
    };
    return c.json(body, 500);
  };
}

export function notFoundHandler(c: Context<{ Variables: AppVariables }>): Response {
  const requestId = getRequestId(c);
  const body: ErrorBody = {
    error: {
      code: 'NOT_FOUND',
      message: 'Route not found',
      requestId,
    },
  };
  return c.json(body, 404);
}
