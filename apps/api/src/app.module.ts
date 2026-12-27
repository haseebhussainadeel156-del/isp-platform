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
    { provide: APP_GUARD, useClass: AuthGuard },
  ],
})
export class AppModule {}
