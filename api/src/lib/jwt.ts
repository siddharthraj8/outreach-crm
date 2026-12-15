import jwt, { type SignOptions } from 'jsonwebtoken';
import { z } from 'zod';
import { unauthenticatedError } from './errors.js';

const uuidSchema = z.string().uuid();

export function signAuthToken(userId: string, secret: string, expiresIn: string): string {
  const options: SignOptions = {
    algorithm: 'HS256',
    expiresIn: expiresIn as SignOptions['expiresIn'],
  };
  return jwt.sign({ sub: userId }, secret, options);
}

export function verifyAuthToken(token: string, secret: string): string {
  try {
    const decoded = jwt.verify(token, secret, { algorithms: ['HS256'] });
    if (typeof decoded === 'string' || typeof decoded.sub !== 'string') {
      throw unauthenticatedError('Invalid or expired token');
    }
    const parsed = uuidSchema.safeParse(decoded.sub);
    if (!parsed.success) {
      throw unauthenticatedError('Invalid or expired token');
    }
    return parsed.data;
  } catch (error) {
    if (error instanceof Error && error.name === 'AppError') {
      throw error;
    }
    throw unauthenticatedError('Invalid or expired token');
  }
}
