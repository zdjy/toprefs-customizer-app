import { ofetch } from 'ofetch'
import { objectValue, onlyFields } from '@toprefs-customizer/design-core'
import { request } from '../client'
import { product, mallImage, faceUrls } from '../mall'
import { parseEditingContext } from '../products/parse'
import { headers, uuid } from './index'

export function trashGeneration(value: unknown) {
  if (value === undefined) return 0
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw Error('删除代次无效')
  return value
}

export function summary(row: Record<string, unknown>) {
  if (row.designName != null && typeof row.designName !== 'string') throw new Error('设计名称无效')
  const item = product(row.product)
  const choice = item.variants.find(v => v.id === row.variantId)
  if ((!choice && !(row.variantId === null && !item.variants.length && item.designable)) || typeof row.listed !== 'boolean' || typeof row.updated !== 'string' ||
      !Number.isFinite(Date.parse(row.updated)) || typeof row.revision !== 'number' ||
      !Number.isSafeInteger(row.revision) || row.revision < 1) throw new Error('设计资料不完整')
  return {
    designName: row.designName || item.name, id: uuid(row.designId), revision: row.revision, listed: row.listed, productId: item.id,
    label: choice?.label ?? '', faceImages: faceUrls(item), image: mallImage(item, choice?.id ?? null), name: item.name,
    updatedAt: Date.parse(row.updated),
    time: new Date(row.updated).toLocaleString('zh-CN', { dateStyle: 'short', timeStyle: 'short' }),
  }
}
const fields = ['generation', 'designName', 'designId', 'revision', 'listed', 'updated', 'variantId', 'product']
export async function copyContext(id: string, owner: string, product: ReturnType<typeof parseEditingContext>['product']) {
  const result = objectValue(await request('/v2/designs/' + uuid(id) + '/copy-context', { method: 'POST', headers: headers(owner) }))
  onlyFields(result, ['contextId', 'policy'])
  return { id: uuid(result.contextId), context: parseEditingContext({ product, policy: result.policy }) }
}
export async function designUsage(owner: string) {
  const data = objectValue(await request('/v2/design-usage', { headers: headers(owner) }))
  onlyFields(data, ['used', 'limit', 'trashEnabled'])
  const { used, limit } = data
  if (typeof used !== 'number' || !Number.isSafeInteger(used) || used < 0 ||
      typeof limit !== 'number' || !Number.isSafeInteger(limit) || limit < 0) {
    throw new Error('设计份数无效')
  }
  return { used, limit, trashEnabled: data.trashEnabled === true }
}

export async function listDesigns(owner: string) {
  const data = objectValue(await request('/v2/designs', { headers: headers(owner) }))
  onlyFields(data, ['items'])
  if (!Array.isArray(data.items)) throw new Error('设计列表无效')
  return data.items.map((value: unknown) => {
    const row = objectValue(value)
    onlyFields(row, fields)
    return { ...summary(row), generation: trashGeneration(row.generation) }
  })
}

export async function loadSavedDesign(id: string, owner: string) {
  const row = objectValue(await request('/v2/designs/' + uuid(id), { headers: headers(owner) }))
  onlyFields(row, [...fields, 'contextId', 'context', 'document'])
  const entry = summary(row)
  const context = parseEditingContext(row.context)
  if (id !== entry.id || context.product.productId !== entry.productId) throw new Error('设计版本不符')
  return {
    ...entry, context, contextId: uuid(row.contextId), document: row.document,
    async original(assetId: string) {
      const blob = await ofetch('/api/v1/design-assets/' + uuid(assetId), {
        headers: headers(owner), responseType: 'blob', timeout: 15000, retry: 0, cache: 'no-store',
      })
      return new File([blob], assetId, { type: blob.type })
    },
  }
}
