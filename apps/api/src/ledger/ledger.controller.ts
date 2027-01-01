import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import type { AuthContext } from '../common/auth-context';
import { CurrentAuth, RequirePermission } from '../common/decorators';
import { parseWith } from '../common/zod';

const listJournalsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  branchId: z.string().uuid().optional(),
});
const reverseJournalBodySchema = z.object({
  reason: z.string().trim().min(3).max(400).default('Manual reversal'),
});
import {
  LedgerService,
  closePeriodSchema,
  createPeriodSchema,
  postJournalSchema,
  reopenPeriodSchema,
  resolveExceptionSchema,
} from './ledger.service';

@ApiTags('Ledger, Reports & Reconciliation')
@ApiCookieAuth('isp_session')
@Controller()
export class LedgerController {
  constructor(private readonly ledger: LedgerService) {}

  @Get('ledger/accounts')
  @RequirePermission('finance.account.read')
  @ApiOperation({ summary: 'List chart of accounts (auto-seeds draft F-001 accounts)' })
  listAccounts(@CurrentAuth() auth: AuthContext) {
    return this.ledger.listAccounts(auth);
  }

  @Post('ledger/accounts/seed')
  @RequirePermission('finance.account.manage')
  @ApiOperation({ summary: 'Idempotently seed default chart of accounts' })
  seedAccounts(@CurrentAuth() auth: AuthContext) {
    return this.ledger.seedAccounts(auth);
  }

  @Get('ledger/periods')
  @RequirePermission('finance.account.read')
  listPeriods(@CurrentAuth() auth: AuthContext) {
    return this.ledger.listPeriods(auth);
  }

  @Post('ledger/periods')
  @RequirePermission('finance.period.close')
  createPeriod(@CurrentAuth() auth: AuthContext, @Body() body: unknown) {
    return this.ledger.createPeriod(auth, parseWith(createPeriodSchema, body));
  }

  @Post('ledger/periods/:id/close')
  @HttpCode(200)
  @RequirePermission('finance.period.close')
  closePeriod(
    @CurrentAuth() auth: AuthContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: unknown,
  ) {
    const input = parseWith(closePeriodSchema, body ?? {});
    return this.ledger.closePeriod(auth, id, input.mode);
  }

  @Post('ledger/periods/:id/reopen')
  @HttpCode(200)
  @RequirePermission('finance.period.reopen')
  reopenPeriod(
    @CurrentAuth() auth: AuthContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: unknown,
  ) {
    const input = parseWith(reopenPeriodSchema, body);
    return this.ledger.reopenPeriod(auth, id, input.reason);
  }

  @Get('ledger/journals')
  @RequirePermission('finance.journal.read')
  listJournals(@CurrentAuth() auth: AuthContext, @Query() rawQuery: Record<string, unknown>) {
    const q = parseWith(listJournalsQuerySchema, rawQuery ?? {});
    return this.ledger.listJournals(auth, q.limit, q.branchId);
  }

  @Get('ledger/journals/:id')
  @RequirePermission('finance.journal.read')
  getJournal(@CurrentAuth() auth: AuthContext, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.ledger.getJournal(auth, id);
  }

  @Post('ledger/journals')
  @RequirePermission('finance.journal.post')
  postJournal(@CurrentAuth() auth: AuthContext, @Body() body: unknown) {
    return this.ledger.postManualJournal(auth, parseWith(postJournalSchema, body));
  }

  @Post('ledger/journals/:id/reverse')
  @HttpCode(200)
  @RequirePermission('finance.journal.reverse')
  reverseJournal(
    @CurrentAuth() auth: AuthContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: unknown,
  ) {
    const input = parseWith(reverseJournalBodySchema, body ?? {});
    return this.ledger.reverseJournal(auth, id, input.reason);
  }

  // Reports
  @Get('reports/trial-balance')
  @RequirePermission('finance.report.read')
  trialBalance(@CurrentAuth() auth: AuthContext, @Query('branchId') branchId?: string) {
    const parsed = branchId ? parseWith(z.string().uuid(), branchId) : undefined;
    return this.ledger.trialBalance(auth, parsed);
  }

  @Get('reports/profit-loss')
  @RequirePermission('finance.report.read')
  profitAndLoss(@CurrentAuth() auth: AuthContext, @Query('branchId') branchId?: string) {
    const parsed = branchId ? parseWith(z.string().uuid(), branchId) : undefined;
    return this.ledger.profitAndLoss(auth, parsed);
  }

  @Get('reports/balance-sheet')
  @RequirePermission('finance.report.read')
  balanceSheet(@CurrentAuth() auth: AuthContext) {
    return this.ledger.balanceSheet(auth);
  }

  @Get('reports/ar-aging')
  @RequirePermission('finance.report.read')
  arAging(@CurrentAuth() auth: AuthContext) {
    return this.ledger.arAging(auth);
  }

  @Get('reports/dashboard-trio')
  @RequirePermission('billing.invoice.read')
  dashboardTrio(@CurrentAuth() auth: AuthContext) {
    return this.ledger.dashboardTrio(auth);
  }

  // Reconciliation
  @Post('reconciliation/run')
  @HttpCode(200)
  @RequirePermission('finance.report.read')
  runReconciliation(@CurrentAuth() auth: AuthContext) {
    return this.ledger.runReconciliation(auth);
  }

  @Get('reconciliation/exceptions')
  @RequirePermission('finance.report.read')
  listExceptions(@CurrentAuth() auth: AuthContext) {
    return this.ledger.listExceptions(auth);
  }

  @Post('reconciliation/exceptions/:id/resolve')
  @HttpCode(200)
  @RequirePermission('finance.journal.post')
  resolveException(
    @CurrentAuth() auth: AuthContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: unknown,
  ) {
    const input = parseWith(resolveExceptionSchema, body);
    return this.ledger.resolveException(auth, id, input.resolutionNote);
  }
}
