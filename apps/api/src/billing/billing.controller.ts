import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthContext } from '../common/auth-context';
import { CurrentAuth, RequirePermission } from '../common/decorators';
import { parseWith } from '../common/zod';
import {
  BillingService,
  createInvoiceSchema,
  createSubscriptionSchema,
  runBillingSchema,
  taxPreviewSchema,
  updateTaxConfigSchema,
  writeOffSchema,
} from './billing.service';

@ApiTags('Billing, Invoices, Tax & Dunning')
@ApiCookieAuth('isp_session')
@Controller()
export class BillingController {
  constructor(private readonly billing: BillingService) {}

  @Get('billing/tax-config')
  @RequirePermission('billing.tax.read')
  getTaxConfig(@CurrentAuth() auth: AuthContext) {
    return this.billing.getTaxConfig(auth);
  }

  @Put('billing/tax-config')
  @RequirePermission('billing.tax.manage')
  updateTaxConfig(@CurrentAuth() auth: AuthContext, @Body() body: unknown) {
    return this.billing.updateTaxConfig(auth, parseWith(updateTaxConfigSchema, body));
  }

  @Post('billing/tax-preview')
  @HttpCode(200)
  @RequirePermission('billing.tax.read')
  previewTax(@CurrentAuth() auth: AuthContext, @Body() body: unknown) {
    return this.billing.previewTax(auth, parseWith(taxPreviewSchema, body));
  }

  @Get('billing/subscriptions')
  @RequirePermission('billing.invoice.read')
  listSubscriptions(@CurrentAuth() auth: AuthContext) {
    return this.billing.listSubscriptions(auth);
  }

  @Post('billing/subscriptions')
  @RequirePermission('billing.invoice.create')
  createSubscription(@CurrentAuth() auth: AuthContext, @Body() body: unknown) {
    return this.billing.createSubscription(auth, parseWith(createSubscriptionSchema, body));
  }

  @Post('billing/subscriptions/:id/reanchor')
  @HttpCode(200)
  @RequirePermission('billing.invoice.create')
  reanchorSubscription(
    @CurrentAuth() auth: AuthContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: unknown,
  ) {
    const paymentDateIso = String((body as { paymentDateIso?: string })?.paymentDateIso ?? '');
    return this.billing.reanchorSubscription(auth, id, paymentDateIso);
  }

  @Get('billing/notices')
  @RequirePermission('billing.invoice.read')
  listNotices(@CurrentAuth() auth: AuthContext) {
    return this.billing.listNotices(auth);
  }

  @Post('billing/notices/generate')
  @HttpCode(200)
  @RequirePermission('billing.invoice.create')
  generateNotices(@CurrentAuth() auth: AuthContext, @Body() body: unknown) {
    const b = (body ?? {}) as { targetDateIso?: string; leadDays?: number };
    return this.billing.generateNotices(auth, b.targetDateIso ?? new Date().toISOString().slice(0, 10), b.leadDays ?? 7);
  }

  @Post('billing/notices/void-sweep')
  @HttpCode(200)
  @RequirePermission('billing.invoice.void')
  voidSweep(@CurrentAuth() auth: AuthContext, @Body() body: unknown) {
    const b = (body ?? {}) as { asOfDateIso?: string };
    return this.billing.voidSweepNotices(auth, b.asOfDateIso ?? new Date().toISOString().slice(0, 10));
  }

  @Post('billing/runs/execute')
  @HttpCode(200)
  @RequirePermission('billing.invoice.issue')
  executeBillingRun(@CurrentAuth() auth: AuthContext, @Body() body: unknown) {
    return this.billing.executeBillingRun(auth, parseWith(runBillingSchema, body));
  }

  @Get('billing/invoices')
  @RequirePermission('billing.invoice.read')
  listInvoices(@CurrentAuth() auth: AuthContext) {
    return this.billing.listInvoices(auth);
  }

  @Get('billing/invoices/:id')
  @RequirePermission('billing.invoice.read')
  getInvoice(@CurrentAuth() auth: AuthContext, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.billing.getInvoice(auth, id);
  }

  @Post('billing/invoices')
  @RequirePermission('billing.invoice.create')
  createInvoice(@CurrentAuth() auth: AuthContext, @Body() body: unknown) {
    return this.billing.createInvoice(auth, parseWith(createInvoiceSchema, body));
  }

  @Post('billing/invoices/:id/issue')
  @HttpCode(200)
  @RequirePermission('billing.invoice.issue')
  issueInvoice(@CurrentAuth() auth: AuthContext, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.billing.issueInvoice(auth, id);
  }

  @Post('billing/invoices/:id/void')
  @HttpCode(200)
  @RequirePermission('billing.invoice.void')
  voidInvoice(@CurrentAuth() auth: AuthContext, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.billing.voidInvoice(auth, id);
  }

  @Post('billing/invoices/:id/credit-note')
  @HttpCode(200)
  @RequirePermission('billing.invoice.credit')
  creditNote(
    @CurrentAuth() auth: AuthContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: unknown,
  ) {
    const reason = String((body as { reason?: string })?.reason ?? 'Credit note');
    return this.billing.createCreditNote(auth, id, reason);
  }

  @Post('billing/invoices/:id/write-off')
  @HttpCode(200)
  @RequirePermission('billing.writeoff.approve')
  writeOff(
    @CurrentAuth() auth: AuthContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: unknown,
  ) {
    const input = parseWith(writeOffSchema, body);
    return this.billing.writeOffInvoice(auth, id, input.reason);
  }

  @Post('billing/invoices/:id/recover')
  @HttpCode(200)
  @RequirePermission('billing.payment.create')
  recover(
    @CurrentAuth() auth: AuthContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: unknown,
  ) {
    const amountMinor = BigInt(String((body as { amountMinor?: string | number })?.amountMinor ?? '0'));
    return this.billing.recoverWrittenOffInvoice(auth, id, amountMinor);
  }

  @Get('arrears/check-history')
  @RequirePermission('subscriber.subscriber.read')
  @ApiOperation({ summary: 'Neutral uncollected-history indicator on phone match (WS-T15)' })
  checkHistory(@CurrentAuth() auth: AuthContext, @Query('phone') phone = '') {
    return this.billing.checkUncollectedHistory(auth, phone);
  }

  @Post('billing/dunning/evaluate')
  @HttpCode(200)
  @RequirePermission('billing.invoice.read')
  evaluateDunning(@CurrentAuth() auth: AuthContext, @Body() body: unknown) {
    const b = (body ?? {}) as { asOfDateIso?: string };
    return this.billing.evaluateDunning(auth, b.asOfDateIso ?? new Date().toISOString().slice(0, 10));
  }
}
