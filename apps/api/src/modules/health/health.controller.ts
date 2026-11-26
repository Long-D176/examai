import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { HealthResponse } from '@examai/contracts';
import { PrismaService } from '../../prisma/prisma.service';

const healthy = (): HealthResponse => ({ status: 'ok', service: 'examai-api', timestamp: new Date().toISOString() });

@ApiTags('health')
@Controller('health')
export class HealthController {
  constructor(private readonly prisma: PrismaService) {}

  @Get('live')
  @ApiOperation({ summary: 'Kiểm tra tiến trình API còn hoạt động' })
  live(): HealthResponse {
    return healthy();
  }

  @Get('ready')
  @ApiOperation({ summary: 'Kiểm tra API và PostgreSQL sẵn sàng' })
  async ready(): Promise<HealthResponse> {
    try {
      await this.prisma.$queryRaw`SELECT 1`;
      return healthy();
    } catch (error) {
      console.error(JSON.stringify({ event: 'readiness_failed', error: String(error) }));
      throw new ServiceUnavailableException('Database chưa sẵn sàng');
    }
  }
}
