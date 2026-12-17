import type { SessionResult } from '@toprefs-customizer/contracts'
import { ApiRequestError, request } from '../client'

export async function readSession(signal: AbortSignal): Promise<SessionResult> {
  const data = await request<unknown>('/v1/session', { signal, credentials: 'omit' })
  if (typeof data !== 'object' || data === null || Object.keys(data).length !== 1 ||
      !('status' in data) || data.status !== 'unavailable') {
    throw new ApiRequestError('internal_error', '无法确认登录状态', null, null)
  }
  return { status: data.status }
}
