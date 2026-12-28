import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthContext } from '../common/auth-context';
import { CurrentAuth, RequirePermission } from '../common/decorators';
import { parseWith } from '../common/zod';
import {
  PartnersService,
  assignPartnerPackageSchema,
  createPartnerSchema,
  reassignParentSchema,
  updatePartnerSchema,
} from './partners.service';

@ApiTags('Partners & Wallets (Model A)')
@ApiCookieAuth('isp_session')
@Controller('partners')
export class PartnersController {
  constructor(private readonly partners: PartnersService) {}

  @Get()
  @RequirePermission('partner.partner.read')
  @ApiOperation({ summary: 'List partners in the typed Model A hierarchy' })
  list(@CurrentAuth() auth: AuthContext) {
    return this.partners.list(auth);
  }

  @Get('tree')
  @RequirePermission('partner.partner.read')
  @ApiOperation({ summary: 'Get nested Franchise -> Dealer -> Sub-Dealer hierarchy tree' })
  tree(@CurrentAuth() auth: AuthContext) {
    return this.partners.tree(auth);
  }

  @Get(':id')
  @RequirePermission('partner.partner.read')
  @ApiOperation({ summary: 'Get partner profile with wallet shell summary' })
  getOne(@CurrentAuth() auth: AuthContext, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.partners.getOne(auth, id);
  }

  @Post()
  @RequirePermission('partner.partner.create')
  @ApiOperation({ summary: 'Create a partner enforcing Model A one-tier-down creation' })
  create(@CurrentAuth() auth: AuthContext, @Body() body: unknown) {
    return this.partners.create(auth, parseWith(createPartnerSchema, body));
  }

  @Patch(':id')
  @RequirePermission('partner.partner.update')
  @ApiOperation({ summary: 'Update partner metadata (direct lineage edits blocked)' })
  update(@CurrentAuth() auth: AuthContext, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    return this.partners.update(auth, id, parseWith(updatePartnerSchema, body));
  }

  @Post(':id/reassign-parent')
  @HttpCode(200)
  @RequirePermission('partner.partner.update')
  @ApiOperation({ summary: 'Admin downline reassignment with whole-chain pricing validation gate' })
  reassignParent(
    @CurrentAuth() auth: AuthContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: unknown,
  ) {
    return this.partners.reassignParent(auth, id, parseWith(reassignParentSchema, body));
  }

  @Get(':id/wallet')
  @RequirePermission('partner.wallet.read')
  @ApiOperation({ summary: 'View partner wallet shell & statement (empty until Phase 3 ledger postings)' })
  wallet(@CurrentAuth() auth: AuthContext, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.partners.getWalletStatement(auth, id);
  }

  @Get(':id/assignments')
  @RequirePermission('partner.partner.read')
  @ApiOperation({ summary: 'List package rate assignments and history for a partner' })
  assignments(@CurrentAuth() auth: AuthContext, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.partners.listAssignments(auth, id);
  }

  @Post(':id/assignments')
  @RequirePermission('catalog.price.assign')
  @ApiOperation({ summary: 'Assign package wholesale + optional reseller retail with whole-chain WS-RATE-001 validation' })
  assignPackage(
    @CurrentAuth() auth: AuthContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: unknown,
  ) {
    return this.partners.assignPackage(auth, id, parseWith(assignPartnerPackageSchema, body));
  }
}
