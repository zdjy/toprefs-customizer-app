import type { DraftDetail, PublicationCheck, PublicationReceipt, PublicationRequest } from '@toprefs-customizer/contracts'
import { objectValue, onlyFields } from '@toprefs-customizer/design-core'
import { request, requestBinaryResponse } from '../client'
import { uuid } from '../designs'
import { adminHeaders, type Operator } from './index'

function product(id: string) { return '/v1/admin/products/' + uuid(id) }

export function startCheck(user: Operator, draft: DraftDetail) {
  return request<PublicationCheck>(product(draft.id) + '/checks', {
    method: 'POST', headers: adminHeaders(user), timeout: 60_000,
    body: { revision: draft.revision, digest: draft.digest, operationId: crypto.randomUUID() },
  })
}

export function checkStatus(user: Operator, id: string, checkId: string) {
  return request<PublicationCheck>(product(id) + '/checks/' + uuid(checkId), { headers: adminHeaders(user) })
}

export function pendingRequest(raw: string): PublicationRequest {
  const input = objectValue(JSON.parse(raw))
  onlyFields(input, ['operationId', 'checkId', 'revision', 'digest', 'expectedVersion', 'confirmed', 'listOnFirstPublish'])
  if (typeof input.revision !== 'number' || !Number.isSafeInteger(input.revision) || input.revision < 1 ||
    typeof input.digest !== 'string' || !/^[a-f0-9]{64}$/.test(input.digest) || input.confirmed !== true ||
    input.listOnFirstPublish !== (input.expectedVersion === null)) throw Error('发布记录无效')
  return { operationId: uuid(input.operationId), checkId: uuid(input.checkId), revision: input.revision,
    digest: input.digest, expectedVersion: input.expectedVersion === null ? null : uuid(input.expectedVersion),
    confirmed: true, listOnFirstPublish: input.listOnFirstPublish }
}

function receipt(raw: unknown, input: PublicationRequest): PublicationReceipt {
  const row = objectValue(raw)
  onlyFields(row, ['operationId', 'status', 'version', 'listed', 'revision'])
  if (row.operationId !== input.operationId || row.status !== 'succeeded' || row.version !== input.checkId ||
    row.revision !== input.revision || typeof row.listed !== 'boolean') throw Error('发布回执无效')
  return { operationId: input.operationId, status: 'succeeded', version: input.checkId, revision: input.revision, listed: row.listed }
}
export async function publish(user: Operator, id: string, input: PublicationRequest) {
  const raw = await request(product(id) + '/publish', { method: 'POST', headers: adminHeaders(user), body: input })
  return receipt(raw, input)
}
export async function lookup(user: Operator, input: PublicationRequest) {
  const data = objectValue(await request('/v1/admin/operations/' + uuid(input.operationId), {
    headers: adminHeaders(user), query: { action: 'publish' },
  }))
  if (data.operationId === input.operationId && data.status === 'uncommitted') return null
  return receipt(data, input)
}

export async function checkFile(user: Operator, id: string, check: PublicationCheck, key: string, confirmed: boolean) {
  const path = product(id) + '/checks/' + uuid(check.checkId) + '/files/' + encodeURIComponent(key)
  const { bytes, contentType } = await requestBinaryResponse(path, {
    method: 'POST', headers: adminHeaders(user), body: { confirmed },
  })
  const type = key === 'production' ? 'application/zip' : 'image/png'
  if (contentType?.split(';')[0] !== type) throw Error('样例格式无效')
  return new Blob([bytes], { type })
}
