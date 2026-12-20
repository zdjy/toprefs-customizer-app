import type { AvailabilityRequest, PublishedProduct } from '@toprefs-customizer/contracts'
import { objectValue, onlyFields } from '@toprefs-customizer/design-core'
import { request } from '../client'
import { uuid } from '../designs'
import { adminHeaders, type Operator } from './index'

const base = '/v1/admin/products/'
export function pendingAvailability(raw: string) {
  const record = objectValue(JSON.parse(raw))
  onlyFields(record, ['id', 'input'])
  const input = objectValue(record.input)
  onlyFields(input, ['operationId', 'expectedVersion', 'expectedAvailabilityRevision', 'listed', 'confirmed'])
  const { expectedAvailabilityRevision, listed } = input
  if (typeof expectedAvailabilityRevision !== 'number' || !Number.isSafeInteger(expectedAvailabilityRevision) ||
    expectedAvailabilityRevision < 0 || typeof listed !== 'boolean' || input.confirmed !== true) throw Error('上下架记录无效')
  const request: AvailabilityRequest = {
    operationId: uuid(input.operationId), expectedVersion: uuid(input.expectedVersion),
    expectedAvailabilityRevision, listed, confirmed: true,
  }
  return { id: uuid(record.id), input: request }
}

function product(input: unknown): PublishedProduct {
  const row = objectValue(input)
  onlyFields(row, ['id', 'name', 'productId', 'version', 'listed', 'availabilityRevision'])
  const { listed, availabilityRevision, name, productId } = row
  if (typeof name !== 'string' || typeof productId !== 'string' || typeof listed !== 'boolean' ||
    typeof availabilityRevision !== 'number' || !Number.isSafeInteger(availabilityRevision) || availabilityRevision < 0) throw Error('商品状态无效')
  return { id: uuid(row.id), version: uuid(row.version), listed, availabilityRevision, name, productId }
}
export async function publishedProducts(user: Operator) {
  const data = objectValue(await request(base + 'published', { headers: adminHeaders(user) }))
  if (!Array.isArray(data.items)) throw Error('商品列表无效')
  return data.items.map(product)
}
export async function currentProduct(user: Operator, id: string) {
  const row = product(await request(base + uuid(id) + '/availability', { headers: adminHeaders(user) }))
  if (row.id !== id) throw Error('商品编号不符')
  return row
}
export async function submitAvailability(user: Operator, id: string, input: AvailabilityRequest, lookup: boolean) {
  const headers = adminHeaders(user)
  const data = objectValue(lookup
    ? await request('/v1/admin/operations/' + uuid(input.operationId), { headers, query: { action: 'availability' } })
    : await request(base + uuid(id) + '/availability', { headers, method: 'POST', body: input }))
  if (data.operationId !== input.operationId) throw Error('操作号不符')
  if (lookup && data.status === 'uncommitted') return false
  if (data.status !== 'succeeded' || data.version !== input.expectedVersion || data.listed !== input.listed ||
    data.availabilityRevision !== input.expectedAvailabilityRevision + 1) throw Error('操作结果待核实')
  return true
}
