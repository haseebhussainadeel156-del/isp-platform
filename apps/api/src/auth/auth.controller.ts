import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Req, Res } from '@nestjs/common';
import { ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { CurrentAuth, Public, clientIp, userAgentOf } from '../common/decorators';
import type { AuthContext } from '../common/auth-context';
import { parseWith } from '../common/zod';
import { AuthService } from './auth.service';
import { clearAuthCookies, setAuthCookies } from './cookies';
import { LoginRateLimiter } from './login-rate-limiter.service';

const loginSchema = z.object({
  email: z.string().trim().email().max(254),
  password: z.string().min(1).max(200),
  tenantSlug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/, 'Use the short workspace name from your invite link.')
    .optional(),
  totp: z
    .string()
    .regex(/^\d{6}$/, 'Enter the 6-digit code.')
    .optional(),
  recoveryCode: z.string().trim().min(8).max(32).optional(),
});

const acceptInviteSchema = z.object({
  token: z.string().min(20).max(200),
  password: z.string().min(10, 'Use at least 10 characters.').max(200),
  name: z.string().trim().min(1).max(100).optional(),
});

const mfaVerifySchema = z.object({
  code: z.string().regex(/^\d{6}$/, 'Enter the 6-digit code.'),
});

const regenerateRecoverySchema = z.object({
  password: z.string().min(1).max(200),
  code: z
    .string()
    .regex(/^\d{6}$/, 'Enter the 6-digit code.')
    .optional(),
});

const passwordResetRequestSchema = z.object({
  email: z.string().trim().email().max(254),
});

const passwordResetConfirmSchema = z.object({
  token: z.string().min(20).max(200),
  newPassword: z.string().min(10, 'Use at least 10 characters.').max(200),
});

@ApiTags('Authentication')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly limiter: LoginRateLimiter,
  ) {}

  @Public()
  @Post('login')
  @HttpCode(200)
  @ApiOperation({ summary: 'Log in with email and password (plus TOTP or one-time recovery code when MFA is on)' })
  async login(@Body() body: unknown, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const input = parseWith(loginSchema, body);
    this.limiter.consumeLogin(clientIp(req), input.email);
    const result = await this.auth.login(input, clientIp(req), userAgentOf(req), req.requestId);
    setAuthCookies(res, result.token, result.csrfToken, result.expiresAt);
    return { data: result.data };
  }

  @Public()
  @Post('accept-invite')
  @HttpCode(200)
  @ApiOperation({ summary: 'Accept an invitation: verify link, set password (new account) and activate membership' })
  async acceptInvite(@Body() body: unknown, @Req() req: Request) {
    const input = parseWith(acceptInviteSchema, body);
    return this.auth.acceptInvite(input, clientIp(req), userAgentOf(req), req.requestId);
  }

  @Public()
  @Post('password-reset/request')
  @HttpCode(200)
  @ApiOperation({ summary: 'Request a short-lived password reset token (generic response prevents enumeration)' })
  async requestPasswordReset(@Body() body: unknown, @Req() req: Request) {
    const input = parseWith(passwordResetRequestSchema, body);
    this.limiter.consume(`reset-ip:${clientIp(req)}`);
    return this.auth.requestPasswordReset(input.email, clientIp(req), userAgentOf(req), req.requestId);
  }

  @Public()
  @Post('password-reset/confirm')
  @HttpCode(200)
  @ApiOperation({ summary: 'Consume a single-use password reset token, update password and revoke active sessions' })
  async confirmPasswordReset(@Body() body: unknown, @Req() req: Request) {
    const input = parseWith(passwordResetConfirmSchema, body);
    return this.auth.confirmPasswordReset(
      input.token,
      input.newPassword,
      clientIp(req),
      userAgentOf(req),
      req.requestId,
    );
  }

  @Post('logout')
  @HttpCode(200)
  @ApiCookieAuth('isp_session')
  @ApiOperation({ summary: 'Revoke the current session and clear cookies' })
  async logout(@CurrentAuth() ctx: AuthContext, @Res({ passthrough: true }) res: Response) {
    await this.auth.logout(
      ctx.sessionId,
      {
        userId: ctx.userId,
        tenantId: ctx.tenantId,
        membershipId: ctx.membershipId,
        isPlatformOwner: ctx.isPlatformOwner,
      },
      ctx.ip,
      ctx.userAgent,
      ctx.requestId,
    );
    clearAuthCookies(res);
    return { data: { ok: true } };
  }

  @Get('me')
  @ApiCookieAuth('isp_session')
  @ApiOperation({ summary: 'Current user, active workspace and live permissions (flags when a relogin is needed)' })
  async me(@CurrentAuth() ctx: AuthContext) {
    return this.auth.me(ctx);
  }

  @Get('sessions')
  @ApiCookieAuth('isp_session')
  @ApiOperation({ summary: 'List your active sessions across devices' })
  async listSessions(@CurrentAuth() ctx: AuthContext) {
    return this.auth.listSessions(ctx);
  }

  @Post('sessions/revoke-others')
  @HttpCode(200)
  @ApiCookieAuth('isp_session')
  @ApiOperation({ summary: 'Revoke all active sessions except the current one' })
  async revokeOtherSessions(@CurrentAuth() ctx: AuthContext) {
    return this.auth.revokeOtherSessions(ctx);
  }

  @Post('sessions/:sessionId/revoke')
  @HttpCode(200)
  @ApiCookieAuth('isp_session')
  @ApiOperation({ summary: 'Revoke one of your own active sessions' })
  async revokeSession(
    @CurrentAuth() ctx: AuthContext,
    @Param('sessionId', new ParseUUIDPipe()) sessionId: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.auth.revokeSession(ctx, sessionId);
    if (sessionId === ctx.sessionId) {
      clearAuthCookies(res);
    }
    return result;
  }

  @Post('mfa/enroll')
  @HttpCode(200)
  @ApiCookieAuth('isp_session')
  @ApiOperation({ summary: 'Start two-factor setup: returns a TOTP secret and otpauth URI' })
  async enrollMfa(@CurrentAuth() ctx: AuthContext) {
    return this.auth.startMfaEnrollment(ctx, ctx.requestId);
  }

  @Post('mfa/verify')
  @HttpCode(200)
  @ApiCookieAuth('isp_session')
  @ApiOperation({ summary: 'Confirm two-factor setup with a 6-digit code, turn MFA on, and issue recovery codes' })
  async verifyMfa(@CurrentAuth() ctx: AuthContext, @Body() body: unknown) {
    const input = parseWith(mfaVerifySchema, body);
    return this.auth.confirmMfaEnrollment(ctx, input.code, ctx.requestId);
  }

  @Post('mfa/recovery-codes/regenerate')
  @HttpCode(200)
  @ApiCookieAuth('isp_session')
  @ApiOperation({ summary: 'Invalidate unused recovery codes and issue a fresh batch (requires password step-up)' })
  async regenerateRecoveryCodes(@CurrentAuth() ctx: AuthContext, @Body() body: unknown) {
    const input = parseWith(regenerateRecoverySchema, body);
    return this.auth.regenerateRecoveryCodes(ctx, input.password, input.code);
  }
}
