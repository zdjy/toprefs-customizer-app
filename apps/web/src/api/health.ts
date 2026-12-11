import { request } from './client'

/** 与 apps/api 的 /api/health 返回的 data 字段一致；页面只展示受控字段。 */
export type DatabaseHealthStatus = 'ok' | 'unavailable'
export type OverallHealthStatus = 'ok' | 'degraded'

export interface HealthReport {
  status: OverallHealthStatus
  checkedAt: string
  database: {
    status: DatabaseHealthStatus
    latencyMs: number | null
    version: string | null
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

/** 严格校验业务数据，接口异常时抛出可展示的错误，不把原始响应当状态用。 */
export function parseHealthReport(payload: unknown): HealthReport {
  if (!isRecord(payload) || (payload.status !== 'ok' && payload.status !== 'degraded')) {
    throw new Error('接口返回的状态结构不符合预期')
  }
  if (typeof payload.checkedAt !== 'string' || !isRecord(payload.database)) {
    throw new Error('接口返回的状态结构不符合预期')
  }
  const database = payload.database
  if (database.status !== 'ok' && database.status !== 'unavailable') {
    throw new Error('接口返回的数据库状态不符合预期')
  }
  const latencyMs = database.latencyMs
  const version = database.version
  if (latencyMs !== null && typeof latencyMs !== 'number') {
    throw new Error('接口返回的数据库延迟不符合预期')
  }
  if (version !== null && typeof version !== 'string') {
    throw new Error('接口返回的数据库版本不符合预期')
  }
  return {
    status: payload.status,
    checkedAt: payload.checkedAt,
    database: { status: database.status, latencyMs, version },
  }
}

/** 读取健康状态；网络、HTTP 与信封错误都由 request() 统一转换成 ApiRequestError。 */
export async function fetchHealth(): Promise<HealthReport> {
  return parseHealthReport(await request<unknown>('/health'))
}
