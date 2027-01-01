import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put } from '@nestjs/common';
import { ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthContext } from '../common/auth-context';
import { CurrentAuth, RequirePermission } from '../common/decorators';
import { parseWith } from '../common/zod';
import {
  PartnersService,
  assignPartnerPackageSchema,
  createPartnerSchema,
  partnerControlsSchema,
  reassignParentSchema,
  setPartnerAreasSchema,
  updatePartnerAssignmentSchema,
  updatePartnerSchema,
  updatePartnerTaxConfigSchema,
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

  @Patch(':id/assignments/:assignmentId')
  @RequirePermission('catalog.price.assign')
  @ApiOperation({ summary: 'Edit a partner package rate assignment (cost price, selling price, end date, note)' })
  updateAssignment(
    @CurrentAuth() auth: AuthContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('assignmentId', new ParseUUIDPipe()) assignmentId: string,
    @Body() body: unknown,
  ) {
    return this.partners.updateAssignment(auth, id, assignmentId, parseWith(updatePartnerAssignmentSchema, body));
  }

  @Delete(':id/assignments/:assignmentId')
  @RequirePermission('catalog.price.assign')
  @ApiOperation({ summary: 'Remove a partner package rate assignment' })
  removeAssignment(
    @CurrentAuth() auth: AuthContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('assignmentId', new ParseUUIDPipe()) assignmentId: string,
  ) {
    return this.partners.removeAssignment(auth, id, assignmentId);
  }

  @Get(':id/subscribers')
  @RequirePermission('partner.partner.read')
  @ApiOperation({ summary: 'List subscribers assigned to this partner' })
  listSubscribers(@CurrentAuth() auth: AuthContext, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.partners.listSubscribers(auth, id);
  }

  @Get(':id/controls')
  @RequirePermission('partner.partner.read')
  @ApiOperation({ summary: 'Get partner feature toggles, limits, and current usage' })
  getControls(@CurrentAuth() auth: AuthContext, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.partners.getControls(auth, id);
  }

  @Put(':id/controls')
  @RequirePermission('partner.partner.update')
  @ApiOperation({ summary: 'Update partner feature toggles and limits (optionally apply to sub-partners)' })
  updateControls(
    @CurrentAuth() auth: AuthContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: unknown,
  ) {
    return this.partners.updateControls(auth, id, parseWith(partnerControlsSchema, body));
  }

  @Get(':id/tax-config')
  @RequirePermission('partner.partner.read')
  @ApiOperation({ summary: 'Get effective tax config (partner override if enabled by Platform Owner, else tenant default)' })
  getTaxConfig(@CurrentAuth() auth: AuthContext, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.partners.getTaxConfig(auth, id);
  }

  @Put(':id/tax-config')
  @RequirePermission('billing.tax.manage')
  @ApiOperation({ summary: 'Set per-partner tax override (requires Platform Owner mode PARTNER_OVERRIDE per C-29)' })
  updateTaxConfig(
    @CurrentAuth() auth: AuthContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: unknown,
  ) {
    return this.partners.updateTaxConfig(auth, id, parseWith(updatePartnerTaxConfigSchema, body));
  }

  @Delete(':id')
  @RequirePermission('partner.partner.update')
  @ApiOperation({ summary: 'Permanently delete an empty partner with no downline, customers, or financial history' })
  remove(@CurrentAuth() auth: AuthContext, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.partners.remove(auth, id);
  }

  @Delete(':id/tax-config')
  @RequirePermission('billing.tax.manage')
  @ApiOperation({ summary: 'Clear per-partner tax override and revert to inheriting tenant default' })
  clearTaxConfig(@CurrentAuth() auth: AuthContext, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.partners.clearTaxConfig(auth, id);
  }

  @Get(':id/areas')
  @RequirePermission('partner.partner.read')
  @ApiOperation({ summary: 'List areas assigned to a partner (unique per tier)' })
  getAreas(@CurrentAuth() auth: AuthContext, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.partners.getAreas(auth, id);
  }

  @Put(':id/areas')
  @RequirePermission('partner.partner.update')
  @ApiOperation({ summary: 'Replace areas assigned to a partner (enforces branch + same-chain + per-tier uniqueness)' })
  setAreas(
    @CurrentAuth() auth: AuthContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: unknown,
  ) {
    return this.partners.setAreas(auth, id, parseWith(setPartnerAreasSchema, body));
  }
}
