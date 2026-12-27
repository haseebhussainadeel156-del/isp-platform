import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentAuth, RequirePermission } from '../common/decorators';
import type { AuthContext } from '../common/auth-context';
import { parseWith } from '../common/zod';
import { StaffService, disableStaffSchema, inviteStaffSchema, updateStaffSchema } from './staff.service';

@ApiTags('Staff & delegation')
@ApiCookieAuth('isp_session')
@Controller('staff')
export class StaffController {
  constructor(private readonly staff: StaffService) {}

  @Get()
  @RequirePermission('identity.user.read')
  @ApiOperation({ summary: 'List staff memberships in scope, with granted and effective permissions' })
  list(@CurrentAuth() auth: AuthContext, @Query() query: Record<string, unknown>) {
    return this.staff.list(auth, query);
  }

  @Post()
  @RequirePermission('identity.user.invite')
  @ApiOperation({ summary: 'Create a staff member directly (with password, no SMTP needed) or via invite link' })
  create(@CurrentAuth() auth: AuthContext, @Body() body: unknown) {
    return this.staff.invite(auth, parseWith(inviteStaffSchema, body));
  }

  @Post('invite')
  @RequirePermission('identity.user.invite')
  @ApiOperation({ summary: 'Create/invite a staff member using a template or custom permissions (password optional)' })
  invite(@CurrentAuth() auth: AuthContext, @Body() body: unknown) {
    return this.staff.invite(auth, parseWith(inviteStaffSchema, body));
  }

  @Post(':membershipId/resend-invite')
  @HttpCode(200)
  @RequirePermission('identity.user.invite')
  @ApiOperation({ summary: 'Revoke previous unused invitation tokens and issue a fresh short-lived link' })
  resendInvite(@CurrentAuth() auth: AuthContext, @Param('membershipId', new ParseUUIDPipe()) membershipId: string) {
    return this.staff.resendInvite(auth, membershipId);
  }

  @Patch(':membershipId')
  @RequirePermission('identity.user.update')
  @ApiOperation({ summary: 'Change role template and/or permissions for staff reporting to you' })
  update(
    @CurrentAuth() auth: AuthContext,
    @Param('membershipId', new ParseUUIDPipe()) membershipId: string,
    @Body() body: unknown,
  ) {
    return this.staff.update(auth, membershipId, parseWith(updateStaffSchema, body));
  }

  @Post(':membershipId/disable')
  @HttpCode(200)
  @RequirePermission('identity.user.disable')
  @ApiOperation({ summary: 'Offboard/disable staff: revokes sessions, optionally reassigns direct reports' })
  disable(
    @CurrentAuth() auth: AuthContext,
    @Param('membershipId', new ParseUUIDPipe()) membershipId: string,
    @Body() body: unknown,
  ) {
    const input = parseWith(disableStaffSchema, body ?? {});
    return this.staff.disable(auth, membershipId, input.reassignToMembershipId);
  }
}
