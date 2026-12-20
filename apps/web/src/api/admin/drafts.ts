import type { DraftDetail, DraftList, ProductDraft } from '@toprefs-customizer/contracts'
import type { DraftAsset, DraftPreview, DraftPurpose, PolicyEntry } from '@toprefs-customizer/contracts'
import { request, requestBinaryResponse } from '../client'
import { uuid } from '../designs'
import { adminHeaders, type Operator } from './index'

const base = '/v1/admin/products'
const policyUrl = '/v1/admin/editing-policies'
export function policies(user: Operator) {
  return request<{ items: PolicyEntry[] }>(policyUrl, { headers: adminHeaders(user) })
}
export function savePolicy(user: Operator, entry: PolicyEntry, policy: Omit<NonNullable<PolicyEntry['policy']>, 'id'> | null) {
  return request<PolicyEntry>(policyUrl, { method: 'POST', headers: adminHeaders(user),
    body: { account: entry.account, expectedVersion: entry.version, policy } })
}
export function uploadAsset(user: Operator, id: string, purpose: DraftPurpose, file: File) {
  return request<Omit<DraftAsset, 'target'>>(base + '/' + uuid(id) + '/assets', {
    method: 'POST', headers: { ...adminHeaders(user), 'Content-Type': 'application/octet-stream' }, query: { purpose }, body: file,
  })
}
export function preview(user: Operator, id: string, revision: number) {
  return request<DraftPreview>(base + '/' + uuid(id) + '/preview', {
    method: 'POST', headers: adminHeaders(user), body: { revision, operationId: crypto.randomUUID() },
  })
}
export async function resource(user: Operator, draft: DraftDetail, asset: DraftAsset) {
  const file = await requestBinaryResponse(base + '/' + uuid(draft.id) + '/assets/' + uuid(asset.id), {
    headers: adminHeaders(user), query: { purpose: asset.purpose, revision: draft.revision },
  })
  if (!file.contentType || !['image/png', 'image/jpeg', 'image/webp'].includes(file.contentType)) throw new Error('素材类型无效')
  return new Blob([file.bytes], { type: file.contentType })
}
export function drafts(user: Operator) {
  return request<DraftList>(base, { headers: adminHeaders(user) })
}
export function detail(user: Operator, id: string, revision?: number) {
  return request<DraftDetail>(base + '/' + uuid(id), { headers: adminHeaders(user), query: { revision } })
}
export function saveDraft(user: Operator, current: DraftDetail | undefined, draft: ProductDraft, operationId: string) {
  return request<DraftDetail>(current ? base + '/' + uuid(current.id) + '/draft' : base, {
    headers: adminHeaders(user), method: current ? 'PUT' : 'POST',
    body: { draft, operationId, expectedRevision: current?.revision ?? 0 },
  })
}
