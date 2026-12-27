import * as fs from 'node:fs';
import * as path from 'node:path';
import dotenv from 'dotenv';
import { z } from 'zod';

let dotenvLoaded = false;

/** Loads .env files once. Real environment variables always win over files. */
export function loadDotenv(): void {
  if (dotenvLoaded) return;
  dotenvLoaded = true;
  const cwd = process.cwd();
  const candidates: string[] = [];
  if (process.env.ENV_FILE) candidates.push(path.resolve(process.env.ENV_FILE));
  if (process.env.NODE_ENV) candidates.push(path.resolve(cwd, `.env.${process.env.NODE_ENV}`));
  candidates.push(path.resolve(cwd, '.env.development'));
  for (const file of candidates) {
    if (fs.existsSync(file)) {
      dotenv.config({ path: file, override: false });
    }
  }
}

const boolString = (defaultValue: 'true' | 'false') =>
  z
    .enum(['true', 'false'])
    .default(defaultValue)
    .transform((v) => v === 'true');

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    API_PORT: z.coerce.number().int().min(1).max(65535).default(3001),
    WEB_ORIGIN: z.string().min(1).default('http://localhost:3000'),
    APP_URL: z.string().min(1).default('http://localhost:3000'),

    DATABASE_URL: z.string().min(1, 'DATABASE_URL is required (restricted app role)'),
    ADMIN_DATABASE_URL: z.string().min(1, 'ADMIN_DATABASE_URL is required (owner/migration role)'),

    REDIS_URL: z.string().min(1).default('redis://127.0.0.1:6379'),

    JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
    ENCRYPTION_KEY: z.string().regex(/^[0-9a-fA-F]{64}$/, 'ENCRYPTION_KEY must be 64 hex characters (32 bytes)'),

    COOKIE_SECURE: boolString('false'),
    SESSION_TTL_MINUTES: z.coerce.number().int().min(5).max(43200).default(480),
    INVITATION_TTL_HOURS: z.coerce.number().int().min(1).max(720).default(72),
    PASSWORD_RESET_TTL_MINUTES: z.coerce.number().int().min(5).max(1440).default(30),
    RECOVERY_CODE_COUNT: z.coerce.number().int().min(4).max(20).default(10),

    STORAGE_LOCAL_DIR: z.string().min(1).default('./data/uploads'),
    EXPOSE_INVITE_TOKEN: boolString('true'),

    LOGIN_RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(30),
    LOGIN_RATE_LIMIT_WINDOW_SECONDS: z.coerce.number().int().min(1).default(60),

    WORKER_RELAY_INTERVAL_MS: z.coerce.number().int().min(100).default(2000),
    SCHEDULER_INTERVAL_MS: z.coerce.number().int().min(100).default(60000),

    DEV_OWNER_EMAIL: z.string().email().default('dev@local.dev'),
    DEV_OWNER_PASSWORD: z.string().min(10).default('devpassword123'),
    DEV_OWNER_NAME: z.string().min(1).default('Dev Owner'),
  })
  .superRefine((env, ctx) => {
    if (env.NODE_ENV !== 'production') return;
    const weak = new Set([
      'dev-only-jwt-secret-change-me-0123456789abcdef0123456789abcdef',
      'test-only-jwt-secret-0123456789abcdef0123456789abcdef0123456789',
    ]);
    if (weak.has(env.JWT_SECRET)) {
      ctx.addIssue({
        code: 'custom',
        path: ['JWT_SECRET'],
        message: 'Default dev JWT secret is forbidden in production',
      });
    }
    if (!env.COOKIE_SECURE) {
      ctx.addIssue({ code: 'custom', path: ['COOKIE_SECURE'], message: 'COOKIE_SECURE must be true in production' });
    }
    if (env.EXPOSE_INVITE_TOKEN) {
      ctx.addIssue({
        code: 'custom',
        path: ['EXPOSE_INVITE_TOKEN'],
        message: 'EXPOSE_INVITE_TOKEN must be false in production (deliver invites by email instead)',
      });
    }
  });

export type AppEnv = z.infer<typeof envSchema>;

let cached: AppEnv | null = null;

/** Validates and caches process.env. Throws a readable error when configuration is wrong. */
export function getEnv(): AppEnv {
  if (cached) return cached;
  loadDotenv();
  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`);
    throw new Error(`Invalid environment configuration:\n${lines.join('\n')}`);
  }
  cached = parsed.data;
  return cached;
}

/** Test helper: clears the cached env and dotenv flag. */
export function resetEnvCache(): void {
  cached = null;
  dotenvLoaded = false;
}
