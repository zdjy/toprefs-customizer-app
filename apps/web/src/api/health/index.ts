import { request } from '../client'
import { parseHealthReport, type HealthReport } from './parse'

export type { DatabaseHealthStatus, HealthReport, OverallHealthStatus } from './parse'
export { parseHealthReport } from './parse'

/** 读取健康状态；网络、HTTP 与信封错误都由 request() 统一转换成 ApiRequestError。 */
export async function fetchHealth(): Promise<HealthReport> {
  return parseHealthReport(await request<unknown>('/health'))
}
