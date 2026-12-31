import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiCookieAuth, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import type { AuthContext } from '../common/auth-context';
import { CurrentAuth, RequirePermission } from '../common/decorators';
import { parseWith } from '../common/zod';

const reverseReasonSchema = z.object({
  reason: z.string().trim().min(3).max(400).default('Admin reversal'),
});
import {
  PaymentsService,
  confirmHandoverSchema,
  recordPaymentSchema,
  trustActivateSchema,
  walletAmountSchema,
  walletTransferSchema,
} from './payments.service';

@ApiTags('Payments, Wallets, Trust & Cash Handover')
@ApiCookieAuth('isp_session')
@Controller()
export class PaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  @Get('payments')
  @RequirePermission('billing.payment.read')
  listPayments(@CurrentAuth() auth: AuthContext) {
    return this.payments.listPayments(auth);
  }

  @Post('payments')
  @RequirePermission('billing.payment.create')
  recordPayment(@CurrentAuth() auth: AuthContext, @Body() body: unknown) {
    return this.payments.recordPayment(auth, parseWith(recordPaymentSchema, body));
  }

  @Get('payments/handovers')
  @RequirePermission('billing.payment.read')
  listHandovers(@CurrentAuth() auth: AuthContext) {
    return this.payments.listHandovers(auth);
  }

  @Post('payments/handovers/:id/confirm')
  @HttpCode(200)
  @RequirePermission('billing.handover.confirm')
  confirmHandover(
    @CurrentAuth() auth: AuthContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: unknown,
  ) {
    return this.payments.confirmHandover(auth, id, parseWith(confirmHandoverSchema, body));
  }

  @Get('wallets/transactions')
  @RequirePermission('partner.wallet.read')
  listWalletTransactions(
    @CurrentAuth() auth: AuthContext,
    @Query('partnerId') partnerId?: string,
    @Query('lineType') lineType?: string,
    @Query('limit') limit?: string,
  ) {
    return this.payments.listWalletTransactions(auth, {
      partnerId: partnerId || undefined,
      lineType: lineType || undefined,
      limit: limit ? Number(limit) : undefined,
    });
  }

  @Post('wallets/:partnerId/deposit')
  @HttpCode(200)
  @RequirePermission('partner.wallet.topup')
  deposit(
    @CurrentAuth() auth: AuthContext,
    @Param('partnerId', new ParseUUIDPipe()) partnerId: string,
    @Body() body: unknown,
  ) {
    return this.payments.depositWallet(auth, partnerId, parseWith(walletAmountSchema, body));
  }

  @Post('wallets/:partnerId/admin-credit')
  @HttpCode(200)
  @RequirePermission('partner.wallet.adjust')
  adminCredit(
    @CurrentAuth() auth: AuthContext,
    @Param('partnerId', new ParseUUIDPipe()) partnerId: string,
    @Body() body: unknown,
  ) {
    return this.payments.adminCreditWallet(auth, partnerId, parseWith(walletAmountSchema, body));
  }

  @Post('wallets/:partnerId/transfer')
  @HttpCode(200)
  @RequirePermission('partner.wallet.adjust')
  transfer(
    @CurrentAuth() auth: AuthContext,
    @Param('partnerId', new ParseUUIDPipe()) partnerId: string,
    @Body() body: unknown,
  ) {
    return this.payments.transferWallet(auth, partnerId, parseWith(walletTransferSchema, body));
  }

  @Post('wallets/:partnerId/withdraw')
  @HttpCode(200)
  @RequirePermission('partner.wallet.withdraw')
  withdraw(
    @CurrentAuth() auth: AuthContext,
    @Param('partnerId', new ParseUUIDPipe()) partnerId: string,
    @Body() body: unknown,
  ) {
    return this.payments.withdrawWallet(auth, partnerId, parseWith(walletAmountSchema, body));
  }

  @Post('wallets/:partnerId/hold')
  @HttpCode(200)
  @RequirePermission('partner.wallet.adjust')
  hold(
    @CurrentAuth() auth: AuthContext,
    @Param('partnerId', new ParseUUIDPipe()) partnerId: string,
    @Body() body: unknown,
  ) {
    return this.payments.holdWallet(auth, partnerId, parseWith(walletAmountSchema, body));
  }

  @Post('wallets/:partnerId/release-hold')
  @HttpCode(200)
  @RequirePermission('partner.wallet.adjust')
  releaseHold(
    @CurrentAuth() auth: AuthContext,
    @Param('partnerId', new ParseUUIDPipe()) partnerId: string,
    @Body() body: unknown,
  ) {
    return this.payments.releaseHoldWallet(auth, partnerId, parseWith(walletAmountSchema, body));
  }

  @Post('wallets/:partnerId/repay-loan')
  @HttpCode(200)
  @RequirePermission('partner.wallet.adjust')
  repayLoan(
    @CurrentAuth() auth: AuthContext,
    @Param('partnerId', new ParseUUIDPipe()) partnerId: string,
    @Body() body: unknown,
  ) {
    return this.payments.repayLoanWallet(auth, partnerId, parseWith(walletAmountSchema, body));
  }

  @Post('wallets/release-pending')
  @HttpCode(200)
  @RequirePermission('partner.wallet.adjust')
  releasePendingMargins(@CurrentAuth() auth: AuthContext) {
    return this.payments.releasePendingMargins(auth);
  }

  @Post('trust/activate')
  @HttpCode(200)
  @RequirePermission('subscriber.service.activate')
  trustActivate(@CurrentAuth() auth: AuthContext, @Body() body: unknown) {
    return this.payments.trustActivate(auth, parseWith(trustActivateSchema, body));
  }

  @Post('trust/reverse/:journalId')
  @HttpCode(200)
  @RequirePermission('finance.journal.reverse')
  reverseActivation(
    @CurrentAuth() auth: AuthContext,
    @Param('journalId', new ParseUUIDPipe()) journalId: string,
    @Body() body: unknown,
  ) {
    const input = parseWith(reverseReasonSchema, body ?? {});
    return this.payments.reverseActivation(auth, journalId, input.reason);
  }
}
