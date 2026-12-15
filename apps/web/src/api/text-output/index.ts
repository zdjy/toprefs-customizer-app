import type { TextOutputResult } from '@toprefs-customizer/contracts'
import { SAMPLE_FONT, type DesignDocument } from '@toprefs-customizer/design-core'
import { ApiRequestError, request, requestBinary } from '../client'
import { parseTextOutputResult } from './parse'

export async function fetchSampleFont(): Promise<Uint8Array> {
  let bytes: ArrayBuffer
  try {
    bytes = await requestBinary('/technical/text-output/font')
  } catch (error: unknown) {
    if (error instanceof ApiRequestError && error.code === 'not_found') {
      throw new ApiRequestError(error.code, '技术检查未启用，请按运行说明启动隔离检查实例', error.status, error.requestId)
    }
    throw error
  }
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  const hash = Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, '0')).join('')
  if (hash !== SAMPLE_FONT.sha256) {
    throw new ApiRequestError('internal_error', '字体校验失败，请重新加载技术检查页', null, null)
  }
  return new Uint8Array(bytes)
}

export async function generateTextOutput(document: DesignDocument): Promise<TextOutputResult> {
  const result = await request<unknown>('/technical/text-output', { method: 'POST', body: document })
  return parseTextOutputResult(result)
}
