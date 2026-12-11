import { Controller, Get } from '@nestjs/common'
import { HealthService } from './health.service'
import type { HealthReport } from './health-status'

@Controller('health')
export class HealthController {
  constructor(private readonly health: HealthService) {}

  /**
   * 运行健康状态。始终返回 200，让页面能读取并展示真实状态；
   * 是否降级由响应体 status 与 database.status 表达。
   */
  @Get()
  check(): Promise<HealthReport> {
    return this.health.check()
  }
}
