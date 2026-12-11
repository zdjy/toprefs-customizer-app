import { Injectable, Logger } from '@nestjs/common'
import { DatabaseService } from '../database/database.service'
import {
  buildDegradedReport,
  buildHealthyReport,
  describeDatabaseFailure,
  type HealthReport,
} from './health-status'

@Injectable()
export class HealthService {
  private readonly logger = new Logger(HealthService.name)

  constructor(private readonly database: DatabaseService) {}

  /** 每次请求真实查询数据库；失败只记录安全原因码并返回降级状态。 */
  async check(): Promise<HealthReport> {
    const startedAt = performance.now()
    try {
      const version = await this.database.readServerMajorVersion()
      const latencyMs = Math.round(performance.now() - startedAt)
      return buildHealthyReport(version, latencyMs)
    } catch (error) {
      this.logger.warn(`数据库健康检查失败：${describeDatabaseFailure(error)}`)
      return buildDegradedReport()
    }
  }
}
