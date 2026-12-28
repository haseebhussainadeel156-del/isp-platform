import { Body, Controller, Get, HttpCode, Post, Query } from '@nestjs/common';
import { ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthContext } from '../common/auth-context';
import { CurrentAuth, RequirePermission } from '../common/decorators';
import { parseWith } from '../common/zod';
import {
  PricingService,
  createCustomerAgreementSchema,
  createResellerAssignmentSchema,
  proratePreviewSchema,
  resolvePriceSchema,
} from './pricing.service';

@ApiTags('Pricing & Proration')
@ApiCookieAuth('isp_session')
@Controller('pricing')
export class PricingController {
  constructor(private readonly pricing: PricingService) {}

  @Get('reseller-assignments')
  @RequirePermission('catalog.package.read')
  @ApiOperation({ summary: 'List reseller package wholesale + assigned retail rates' })
  listResellerAssignments(
    @CurrentAuth() auth: AuthContext,
    @Query('resellerRef') resellerRef?: string,
    @Query('packageId') packageId?: string,
  ) {
    return this.pricing.listResellerAssignments(auth, { resellerRef, packageId });
  }

  @Post('reseller-assignments')
  @RequirePermission('catalog.price.assign')
  @ApiOperation({ summary: 'Assign a package to a reseller with wholesale and optional reseller retail price' })
  createResellerAssignment(@CurrentAuth() auth: AuthContext, @Body() body: unknown) {
    return this.pricing.createResellerAssignment(auth, parseWith(createResellerAssignmentSchema, body));
  }

  @Get('customer-agreements')
  @RequirePermission('catalog.package.read')
  @ApiOperation({ summary: 'List effective-dated customer price agreements' })
  listCustomerAgreements(
    @CurrentAuth() auth: AuthContext,
    @Query('subscriberRef') subscriberRef?: string,
    @Query('packageId') packageId?: string,
  ) {
    return this.pricing.listCustomerAgreements(auth, { subscriberRef, packageId });
  }

  @Post('customer-agreements')
  @RequirePermission('catalog.price.assign')
  @ApiOperation({ summary: 'Create a customer price agreement (enforces wholesale floor unless admin override)' })
  createCustomerAgreement(@CurrentAuth() auth: AuthContext, @Body() body: unknown) {
    return this.pricing.createCustomerAgreement(auth, parseWith(createCustomerAgreementSchema, body));
  }

  @Post('resolve')
  @HttpCode(200)
  @RequirePermission('catalog.package.read')
  @ApiOperation({ summary: 'Resolve 3-layer retail price + fixed-30 proration for any day count (1–365)' })
  resolve(@CurrentAuth() auth: AuthContext, @Body() body: unknown) {
    return this.pricing.resolve(auth, parseWith(resolvePriceSchema, body));
  }

  @Post('prorate')
  @HttpCode(200)
  @RequirePermission('catalog.package.read')
  @ApiOperation({ summary: 'Compute C-18 fixed-30 proration preview for arbitrary retail/wholesale & currency step' })
  prorate(@Body() body: unknown) {
    return this.pricing.prorate(parseWith(proratePreviewSchema, body));
  }
}
