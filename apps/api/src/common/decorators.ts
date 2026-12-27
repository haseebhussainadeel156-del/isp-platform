import { SetMetadata, createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';
import type { AuthContext } from './auth-context';
import { AppError } from './errors';

export const IS_PUBLIC_KEY = 'isp:isPublic';
/** Marks a route as reachable without logging in. */
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);

export const PERMISSION_KEY = 'isp:permission';
/** Requires the permission to be both in the live effective set and in the token snapshot. */
export const RequirePermission = (permission: string) => SetMetadata(PERMISSION_KEY, permission);

export const PLATFORM_ONLY_KEY = 'isp:platformOnly';
/** Platform Owner (vendor) endpoints. Tenant staff can never call these. */
export const PlatformOnly = () => SetMetadata(PLATFORM_ONLY_KEY, true);

export const CurrentAuth = createParamDecorator((_data: unknown, ctx: ExecutionContext): AuthContext => {
  const req = ctx.switchToHttp().getRequest<Request>();
  if (!req.auth) throw new AppError(401, 'UNAUTHENTICATED', 'Please log in to continue.');
  return req.auth;
});

export function clientIp(req: Request): string {
  return (req.ip || req.socket.remoteAddress || 'unknown').replace(/^::ffff:/, '').slice(0, 64);
}

export function userAgentOf(req: Request): string {
  return String(req.headers['user-agent'] ?? '').slice(0, 400);
}
