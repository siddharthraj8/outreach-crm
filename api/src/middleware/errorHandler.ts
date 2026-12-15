import type { NextFunction, Request, Response } from 'express';
import { MulterError } from 'multer';
import { ZodError } from 'zod';
import { AppError, type ErrorCode } from '../lib/errors.js';
import type { Logger } from '../lib/logger.js';
import { getRequestId } from './requestContext.js';

interface ErrorBody {
  error: {
    code: ErrorCode;
    message: string;
    requestId: string;
  };
}

function isMalformedJsonError(err: unknown): boolean {
  if (!(err instanceof SyntaxError)) {
    return false;
  }
  const record = err as SyntaxError & { status?: unknown; type?: unknown };
  return record.status === 400 || record.type === 'entity.parse.failed';
}

function isPayloadTooLargeError(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) {
    return false;
  }
  const record = err as { status?: unknown; type?: unknown };
  return record.status === 413 || record.type === 'entity.too.large';
}

export function createErrorHandler(logger: Logger) {
  return function errorHandler(
    err: unknown,
    req: Request,
    res: Response,
    _next: NextFunction,
  ): void {
    const requestId = getRequestId(req, res);

    if (err instanceof AppError) {
      const body: ErrorBody = {
        error: {
          code: err.code,
          message: err.message,
          requestId,
        },
      };
      res.status(err.statusCode).json(body);
      return;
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
      res.status(400).json(body);
      return;
    }

    if (isMalformedJsonError(err)) {
      const body: ErrorBody = {
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid JSON request body',
          requestId,
        },
      };
      res.status(400).json(body);
      return;
    }

    if (isPayloadTooLargeError(err)) {
      const body: ErrorBody = {
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Uploaded payload exceeds maximum allowed size',
          requestId,
        },
      };
      res.status(400).json(body);
      return;
    }

    if (err instanceof MulterError) {
      const body: ErrorBody = {
        error: {
          code: 'VALIDATION_ERROR',
          message: err.message,
          requestId,
        },
      };
      res.status(400).json(body);
      return;
    }

    const name = err instanceof Error ? err.name : 'UnknownError';
    const message = err instanceof Error ? err.message : String(err);
    logger.error('unhandled_error', {
      requestId,
      name,
      message,
    });

    const body: ErrorBody = {
      error: {
        code: 'INTERNAL_ERROR',
        message: 'Internal server error',
        requestId,
      },
    };
    res.status(500).json(body);
  };
}

export function notFoundHandler(req: Request, res: Response): void {
  const requestId = getRequestId(req, res);
  const body: ErrorBody = {
    error: {
      code: 'NOT_FOUND',
      message: 'Route not found',
      requestId,
    },
  };
  res.status(404).json(body);
}
