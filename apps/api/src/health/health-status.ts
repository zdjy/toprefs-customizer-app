/** 运行状态报告：数据库为可选依赖，不可用时整体降级但接口仍可返回真实状态。 */
export type DatabaseHealthStatus = 'ok' | 'unavailable'
export type OverallHealthStatus = 'ok' | 'degraded'

export interface DatabaseHealth {
  status: DatabaseHealthStatus
  /** 数据库往返耗时；不可用时为 null，不猜测。 */
  latencyMs: number | null
  /** PostgreSQL 主版本号（如 "18"）；不可用时为 null。 */
  version: string | null
}

export interface HealthReport {
  status: OverallHealthStatus
  checkedAt: string
  database: DatabaseHealth
}

const SAFE_REASON_PATTERN = /^[A-Za-z0-9_]{1,64}$/

/** 把任意数据库错误收敛为可记录的短原因码，避免把连接串、主机、SQL 原文写进日志或响应。 */
export function describeDatabaseFailure(error: unknown): string {
  if (typeof error === 'object' && error !== null) {
    const code = (error as { code?: unknown }).code
    if (typeof code === 'string' && SAFE_REASON_PATTERN.test(code)) {
      return code
    }
  }
  return 'unexpected_database_error'
}

export function buildHealthyReport(version: string, latencyMs: number, checkedAt: Date = new Date()): HealthReport {
  return {
    status: 'ok',
    checkedAt: checkedAt.toISOString(),
    database: { status: 'ok', latencyMs, version },
  }
}

export function buildDegradedReport(checkedAt: Date = new Date()): HealthReport {
  return {
    status: 'degraded',
    checkedAt: checkedAt.toISOString(),
    database: { status: 'unavailable', latencyMs: null, version: null },
  }
}

/** 版本号读取失败时使用的稳定原因码，与 PostgreSQL 自身错误码区分。 */
export class UnreadableServerVersionError extends Error {
  readonly code = 'server_version_unreadable'

  constructor() {
    super('无法从数据库读取版本信息')
  }
}
