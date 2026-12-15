export type ErrorCode =
  | 'VALIDATION_ERROR'
  | 'UNAUTHENTICATED'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'BUSINESS_RULE_VIOLATION'
  | 'RATE_LIMITED'
  | 'INTERNAL_ERROR';

export type ErrorStatusCode = 400 | 401 | 404 | 409 | 422 | 429 | 500;

export class AppError extends Error {
  readonly statusCode: ErrorStatusCode;
  readonly code: ErrorCode;

  constructor(statusCode: ErrorStatusCode, code: ErrorCode, message: string) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export function validationError(message: string): AppError {
  return new AppError(400, 'VALIDATION_ERROR', message);
}

export function unauthenticatedError(message = 'Authentication required'): AppError {
  return new AppError(401, 'UNAUTHENTICATED', message);
}

export function notFoundError(message = 'Resource not found'): AppError {
  return new AppError(404, 'NOT_FOUND', message);
}

export function conflictError(message: string): AppError {
  return new AppError(409, 'CONFLICT', message);
}

export function businessRuleError(message: string): AppError {
  return new AppError(422, 'BUSINESS_RULE_VIOLATION', message);
}

export function rateLimitedError(message = 'Too many requests'): AppError {
  return new AppError(429, 'RATE_LIMITED', message);
}
