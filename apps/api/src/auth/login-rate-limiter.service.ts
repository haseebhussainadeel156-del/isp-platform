import { Injectable } from '@nestjs/common';
import { getEnv } from '@isp/config';
import { AppError } from '../common/errors';

interface Window {
  startedAt: number;
  count: number;
}

/**
 * Small in-process fixed-window limiter for the login endpoint.
 * Single-process deployments (systemd) are fully covered; a multi-process
 * deployment should move this counter to Redis — noted in the Phase 1 report.
 */
@Injectable()
export class LoginRateLimiter {
  private readonly windows = new Map<string, Window>();

  consume(key: string, maxOverride?: number): void {
    const env = getEnv();
    const now = Date.now();
    const windowMs = env.LOGIN_RATE_LIMIT_WINDOW_SECONDS * 1000;
    const max = maxOverride ?? env.LOGIN_RATE_LIMIT_MAX;
    const current = this.windows.get(key);
    if (!current || now - current.startedAt >= windowMs) {
      this.windows.set(key, { startedAt: now, count: 1 });
      if (this.windows.size > 10_000) this.prune(now, windowMs);
      return;
    }
    current.count += 1;
    if (current.count > max) {
      throw new AppError(429, 'TOO_MANY_ATTEMPTS', 'Too many login attempts. Please wait a minute and try again.');
    }
  }

  /** Consumes both network (IP) and account (email) rate-limit buckets. */
  consumeLogin(ip: string, email: string): void {
    const normalizedEmail = email.trim().toLowerCase();
    this.consume(`ip:${ip}`);
    if (normalizedEmail) {
      this.consume(`email:${normalizedEmail}`);
    }
  }

  /** Clears a rate-limit bucket (used in tests or after verified recovery). */
  reset(key?: string): void {
    if (key) {
      this.windows.delete(key);
    } else {
      this.windows.clear();
    }
  }

  private prune(now: number, windowMs: number): void {
    for (const [key, value] of this.windows) {
      if (now - value.startedAt >= windowMs) this.windows.delete(key);
    }
  }
}
