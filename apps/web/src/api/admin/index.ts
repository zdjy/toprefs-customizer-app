import type { AdminAccess, AdminAccount, AdminChange, AdminRecord, ControlReceipt } from '@toprefs-customizer/contracts'
import { request } from '../client'
import { headers, uuid } from '../designs'
import { objectValue, onlyFields } from '@toprefs-customizer/design-core'
import { summary, trashGeneration } from '../designs/library'

export type Operator = { owner: string; version: number }
export async function readAccess(owner: string) {
  const data = await request<AdminAccess>('/v1/admin/access', { headers: headers(owner) })
  if (!Number.isSafeInteger(data.account) || !Number.isSafeInteger(data.version) || data.version < 1 ||
    (data.role !== 'owner' && data.role !== 'administrator')) throw Error('管理权限无效')
  return data
}
export function adminHeaders(user: Operator) {
  return { ...headers(user.owner), 'X-Admin-Version': String(user.version) }
}
export function accountList(user: Operator) {
  return request<{ limit: number; items: AdminAccount[] }>('/v1/admin/accounts', { headers: adminHeaders(user) })
}
export function changeAccess(user: Operator, input: AdminChange) {
  return request<ControlReceipt>('/v1/admin/administrators', { method: 'POST', headers: adminHeaders(user), body: input })
}
export function operation(user: Operator, id: string) {
  return request<ControlReceipt>('/v1/admin/operations/' + uuid(id), { headers: adminHeaders(user) })
}
export function updateLimit(user: Operator, account: number | null, limit: number | null) {
  return request('/v1/admin/limits', { method: 'POST', headers: adminHeaders(user), body: { account, limit } })
}
export function records(user: Operator) {
  return request<{ items: AdminRecord[] }>('/v1/admin/operation-records', { headers: adminHeaders(user) })
}

function readDesign(value: unknown, detail = false) {
  const row = objectValue(value)
  onlyFields(row, ['generation', 'account', 'designName', 'designId', 'revision', 'updated', 'variantId', 'listed', 'product', ...(detail ? ['regions', 'issues'] : [])])
  if (typeof row.account !== 'number' || !Number.isSafeInteger(row.account)) throw Error('账号编号无效')
  return { ...summary(row), generation: trashGeneration(row.generation), account: row.account }
}
export async function adminDesigns(user: Operator) {
  const data = objectValue(await request('/v1/admin/designs', { headers: adminHeaders(user) }))
  if (!Array.isArray(data.items)) throw Error('设计列表无效')
  return data.items.map(item => readDesign(item))
}
export async function adminDesign(user: Operator, id: string) {
  const data = objectValue(await request('/v1/admin/designs/' + uuid(id), { headers: adminHeaders(user) }))
  const entry = readDesign(data, true)
  if (entry.id !== id || !Array.isArray(data.regions)) throw Error('设计详情无效')
  const regions = data.regions.map(value => {
    const row = objectValue(value)
    if (typeof row.layers !== 'number' || !Number.isSafeInteger(row.layers)) throw Error('图层数无效')
    return row.layers
  })
  if (!Array.isArray(data.issues) || !data.issues.every((item: unknown) => typeof item === 'string')) throw Error('上限提示无效')
  return { ...entry, regions, issues: data.issues as string[] }
}
