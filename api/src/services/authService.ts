import argon2 from 'argon2';
import { z } from 'zod';
import type { DbClient } from '../db/client.js';
import { normalizedEmailSchema } from '../lib/email.js';
import { conflictError, unauthenticatedError } from '../lib/errors.js';
import { signAuthToken } from '../lib/jwt.js';

export interface PublicUser {
  id: string;
  email: string;
  followupWaitDays: number;
  maxFollowups: number;
  createdAt: string;
}

export interface AuthResult {
  token: string;
  user: PublicUser;
}

export interface AuthConfig {
  jwtSecret: string;
  jwtExpiresIn: string;
}

interface PublicUserRow {
  id: string;
  email: string;
  followup_wait_days: number;
  max_followups: number;
  created_at: Date;
}

interface LoginUserRow extends PublicUserRow {
  password_hash: string;
}

const registerSchema = z
  .object({
    email: normalizedEmailSchema,
    password: z
      .string()
      .min(8, 'Password must be at least 8 characters')
      .max(128, 'Password must be at most 128 characters'),
  })
  .strict();

const loginSchema = z
  .object({
    email: normalizedEmailSchema,
    password: z.string().min(1, 'Password is required'),
  })
  .strict();

function toPublicUser(row: PublicUserRow): PublicUser {
  return {
    id: row.id,
    email: row.email,
    followupWaitDays: row.followup_wait_days,
    maxFollowups: row.max_followups,
    createdAt: row.created_at.toISOString(),
  };
}

export async function registerUser(
  sql: DbClient,
  config: AuthConfig,
  rawInput: unknown,
): Promise<AuthResult> {
  const input = registerSchema.parse(rawInput);
  const passwordHash = await argon2.hash(input.password, { type: argon2.argon2id });

  const [created] = await sql<PublicUserRow[]>`
    INSERT INTO users (email, password_hash)
    VALUES (${input.email}, ${passwordHash})
    ON CONFLICT (email) DO NOTHING
    RETURNING id, email, followup_wait_days, max_followups, created_at
  `;

  if (!created) {
    throw conflictError('Email is already registered');
  }

  const token = signAuthToken(created.id, config.jwtSecret, config.jwtExpiresIn);
  return {
    token,
    user: toPublicUser(created),
  };
}

export async function loginUser(
  sql: DbClient,
  config: AuthConfig,
  rawInput: unknown,
): Promise<AuthResult> {
  const input = loginSchema.parse(rawInput);

  const [userRow] = await sql<LoginUserRow[]>`
    SELECT id, email, password_hash, followup_wait_days, max_followups, created_at
    FROM users
    WHERE email = ${input.email}
  `;

  if (!userRow) {
    throw unauthenticatedError('Invalid email or password');
  }

  const valid = await argon2.verify(userRow.password_hash, input.password);
  if (!valid) {
    throw unauthenticatedError('Invalid email or password');
  }

  const token = signAuthToken(userRow.id, config.jwtSecret, config.jwtExpiresIn);
  return {
    token,
    user: toPublicUser(userRow),
  };
}
