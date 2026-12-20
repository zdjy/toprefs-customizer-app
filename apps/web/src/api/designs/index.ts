import { objectValue, onlyFields, type EditorDocument } from '@toprefs-customizer/design-core'
import { ApiRequestError, request } from '../client'
import { session } from '../mall'

export async function identity() {
  const state = await session(AbortSignal.timeout(15000))
  return state.status === 'authenticated' ? state.id : ''
}
export function exportPath(version?: number) {
  return version === undefined ? '/v1' : '/v1/admin'
}
export function headers(owner: string, version?: number) {
  return { ...(version === undefined ? {} : { 'X-Admin-Version': String(version) }), 'X-Mall-Action': 'same-origin', 'X-Expected-Account': owner }
}
export function uuid(input: unknown): string {
  if (typeof input !== 'string' || !/^[a-f0-9-]{36}$/.test(input)) throw new Error('编号无效')
  return input
}
export interface Snapshot {
  designName?: string
  contextId: string
  operationId: string
  document: EditorDocument
  expectedRevision: number
}
export async function upload(owner: string, id: string, file: File) {
  const data = objectValue(await request('/v1/design-assets/' + uuid(id), {
    headers: { ...headers(owner), 'Content-Type': 'application/octet-stream' }, method: 'POST', body: file,
  }))
  if (data.assetId !== id) throw new Error('图片未确认')
}
export async function persist(owner: string, id: string, snapshot: Snapshot, queryOnly: boolean) {
  const lookup = async () => {
    try {
      return await request('/v1/design-operations/' + snapshot.operationId, { headers: headers(owner) })
    } catch (error) {
      if (error instanceof ApiRequestError && error.status === 404) return undefined
      throw new Error('保存回执暂不可用')
    }
  }
  const result = queryOnly ? await lookup() : await request('/v2/designs' + (id ? '/' + uuid(id) : ''), {
    method: id ? 'PUT' : 'POST', headers: headers(owner), body: snapshot,
  }).catch(error => {
    if (error instanceof ApiRequestError && (error.reason === 'product_image_missing' || (error.status && error.status < 500))) throw error
    return lookup()
  })
  if (result === undefined) return null
  const receipt = objectValue(result)
  onlyFields(receipt, ['operationId','designId','revision'])
  if (receipt.operationId !== snapshot.operationId || receipt.revision !== snapshot.expectedRevision + 1 ||
      (id && receipt.designId !== id)) throw new Error('回执不匹配')
  return { id: uuid(receipt.designId), revision: snapshot.expectedRevision + 1 }
}
