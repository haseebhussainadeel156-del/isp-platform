import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { DatabaseModule } from './database/database.module';
import { AuditController } from './audit/audit.controller';
import { AuthController } from './auth/auth.controller';
import { AuthGuard } from './auth/auth.guard';
import { AuthService } from './auth/auth.service';
import { LoginRateLimiter } from './auth/login-rate-limiter.service';
import { BranchesController } from './branches/branches.controller';
import { BranchesService } from './branches/branches.service';
import { DashboardController } from './dashboard/dashboard.controller';
import { FilesController } from './files/files.controller';
import { FilesService } from './files/files.service';
import { HealthController } from './health/health.controller';
import { PlatformController } from './platform/platform.controller';
import { TenantService } from './platform/tenant.service';
import { RbacController } from './rbac/rbac.controller';
import { RbacService } from './rbac/rbac.service';
import { SettingsController } from './settings/settings.controller';
import { SettingsService } from './settings/settings.service';
import { StaffController } from './staff/staff.controller';
import { StaffService } from './staff/staff.service';
import { AreasController } from './areas/areas.controller';
import { AreasService } from './areas/areas.service';
import { PoliciesController } from './policies/policies.controller';
import { PoliciesService } from './policies/policies.service';
import { PackagesController } from './packages/packages.controller';
import { PackagesService } from './packages/packages.service';
import { PricingController } from './pricing/pricing.controller';
import { PricingService } from './pricing/pricing.service';
import { SubscribersController } from './subscribers/subscribers.controller';
import { SubscribersService } from './subscribers/subscribers.service';
import { BulkJobsController } from './bulk-jobs/bulk-jobs.controller';
import { BulkJobsService } from './bulk-jobs/bulk-jobs.service';
import { ImportsController } from './imports/imports.controller';
import { ImportsService } from './imports/imports.service';
import { PartnersController } from './partners/partners.controller';
import { PartnersService } from './partners/partners.service';
import { SearchController } from './search/search.controller';
import { SearchService } from './search/search.service';
import { LedgerController } from './ledger/ledger.controller';
import { LedgerService } from './ledger/ledger.service';
import { BillingController } from './billing/billing.controller';
import { BillingService } from './billing/billing.service';
import { PaymentsController } from './payments/payments.controller';
import { PaymentsService } from './payments/payments.service';
import { InventoryController } from './inventory/inventory.controller';
import { InventoryService } from './inventory/inventory.service';

@Module({
  imports: [DatabaseModule],
  controllers: [
    HealthController,
    AuthController,
    PlatformController,
    RbacController,
    BranchesController,
    StaffController,
    SettingsController,
    AuditController,
    FilesController,
    DashboardController,
    AreasController,
    PoliciesController,
    PackagesController,
    PricingController,
    SubscribersController,
    BulkJobsController,
    ImportsController,
    PartnersController,
    SearchController,
    LedgerController,
    BillingController,
    PaymentsController,
    InventoryController,
  ],
  providers: [
    RbacService,
    AuthService,
    LoginRateLimiter,
    TenantService,
    BranchesService,
    StaffService,
    SettingsService,
    FilesService,
    AreasService,
    PoliciesService,
    PackagesService,
    PricingService,
    SubscribersService,
    BulkJobsService,
    ImportsService,
    PartnersService,
    SearchService,
    LedgerService,
    BillingService,
    PaymentsService,
    InventoryService,
    { provide: APP_GUARD, useClass: AuthGuard },
  ],
})
export class AppModule {}
