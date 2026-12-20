import { ApiRequestError, request, requestBinaryResponse } from '../client'
import { headers, uuid } from './index'

function thumbnailPath(id: string, revision: number) {
  return '/v2/designs/' + uuid(id) + '/thumbnail?revision=' + revision
}

export async function retryThumbnail(owner: string, id: string, revision: number, signal: AbortSignal) {
  const result = await request<unknown>(thumbnailPath(id, revision), {
    method: 'POST', headers: headers(owner), signal,
  })
  if (!result || typeof result !== 'object' || !('status' in result) || result.status !== 'pending') {
    throw new Error('未确认缩略图任务')
  }
}

export async function thumbnail(owner: string, id: string, revision: number, signal: AbortSignal, version?: number) {
  const path = thumbnailPath(id, revision)
  const response = await requestBinaryResponse(version ? path.replace('/v2/', '/v1/admin/') : path, {
    headers: headers(owner, version), signal,
  })
  if (response.status === 200 && response.contentType?.split(';')[0] === 'image/png') {
    return new Blob([response.bytes], { type: 'image/png' })
  }
  if (response.status === 202) {
    try {
      const envelope: unknown = JSON.parse(new TextDecoder().decode(response.bytes))
      if (typeof envelope === 'object' && envelope !== null && 'ok' in envelope && envelope.ok === true &&
          'data' in envelope && typeof envelope.data === 'object' && envelope.data !== null &&
          'status' in envelope.data && envelope.data.status === 'pending') return null
    } catch {
      // 非信封响应不作为图片使用，也不展示响应原文。
    }
  }
  throw new ApiRequestError('internal_error', '缩略图响应不符合预期', response.status, null)
}
