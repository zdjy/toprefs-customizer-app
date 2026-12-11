import { randomUUID } from 'node:crypto'
import type { ApiMeta } from '@toprefs-customizer/contracts'

/** 生成响应元信息；requestId 便于把用户反馈与服务端日志对应起来。 */
export function buildResponseMeta(): ApiMeta {
  return {
    requestId: `r-${randomUUID()}`,
    serverTime: new Date().toISOString(),
  }
}
