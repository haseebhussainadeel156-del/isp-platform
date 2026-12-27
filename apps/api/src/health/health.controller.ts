import { Controller, Get } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public } from '../common/decorators';
import { DatabaseService } from '../database/database.module';

@ApiTags('Health')
@Controller('health')
export class HealthController {
  constructor(private readonly db: DatabaseService) {}

  @Public()
  @Get()
  @ApiOperation({ summary: 'Liveness + database connectivity check' })
  async health() {
    try {
      await this.db.admin.$queryRaw`SELECT 1`;
      return { data: { status: 'ok', database: 'up', time: new Date().toISOString() } };
    } catch {
      return { data: { status: 'degraded', database: 'down', time: new Date().toISOString() } };
    }
  }
}
