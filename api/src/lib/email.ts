import { z } from 'zod';
import { validationError } from './errors.js';

export const normalizedEmailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.string().email('Invalid email address'));

export function normalizeEmail(raw: string): string {
  const result = normalizedEmailSchema.safeParse(raw);
  if (!result.success) {
    throw validationError('Invalid email address');
  }
  return result.data;
}
