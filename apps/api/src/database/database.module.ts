import { Global, Injectable, Module, OnModuleDestroy } from '@nestjs/common';
import { getEnv } from '@isp/config';
import { Prisma, PrismaClient, withTenantContext } from '@isp/database';

/**
 * Two pools on purpose:
 *  - admin: schema-owner connection used only by auth bootstrap, platform
 *    operations, the permission resolver and background jobs (bypasses RLS).
 *  - app: restricted role (isp_app) used for every tenant request. RLS is
 *    enforced on it by PostgreSQL, so a missing WHERE clause cannot leak data.
 */
@Injectable()
export class DatabaseService implements OnModuleDestroy {
  readonly admin: PrismaClient;
  readonly app: PrismaClient;

  constructor() {
    const env = getEnv();
    this.admin = new PrismaClient({ datasourceUrl: env.ADMIN_DATABASE_URL });
    this.app = new PrismaClient({ datasourceUrl: env.DATABASE_URL });
  }

  /**
   * Runs `fn` in a transaction bound to one tenant. `set_config(..., true)` is
   * transaction-local, so pooled connections never carry a tenant to the next request.
   */
  withTenant<T>(tenantId: string, fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    return withTenantContext(this.app, tenantId, fn);
  }

  async onModuleDestroy(): Promise<void> {
    await Promise.allSettled([this.admin.$disconnect(), this.app.$disconnect()]);
  }
}

@Global()
@Module({
  providers: [DatabaseService],
  exports: [DatabaseService],
})
export class DatabaseModule {}
