import type { MallItem, MallContext, SessionResult } from '@toprefs-customizer/contracts'
import { objectValue, onlyFields } from '@toprefs-customizer/design-core'
import { request, ApiRequestError } from '../client'
import { parseEditingContext } from '../products/parse'

function value(input: unknown, pattern = /^.{1,100}$/u): string {
  if (typeof input !== 'string' || !pattern.test(input)) throw new Error('商城资料无效')
  return input
}
let mode: Promise<boolean> | undefined
export function catalogMode(): Promise<boolean> {
  mode ??= request<unknown>('/v1/catalog-mode').then(raw => {
    const result = objectValue(raw)
    if (typeof result.enabled !== 'boolean') throw new Error('目录状态无效')
    return result.enabled
  }).catch(error => { mode = undefined; throw error })
  return mode
}
const numeric = /^[1-9]\d{0,15}$/
const photo = /^(?:[a-f0-9]{64}|[0-9]+-(main|variant-[0-9]+))[.](png|webp)$/
const price = /^[0-9]+[.][0-9]{2}$/
export function mallImage(item: MallItem, variantId: string | null): string {
  if (item.image === 'whistle' || item.image === 'shirt') return `/mall/${item.image}.svg`
  const image = item.variants.find(v => v.id === variantId)?.image ?? item.image
  if (!image) return '/mall/missing.svg'
  if (/^[a-f0-9]{64}[.]/.test(image)) return '/api/v1/product-images/' + value(image, photo)
  return `/api/v1/mall/images/${value(image, photo)}`
}
export function faceUrls(item: MallItem) {
  return item.faceImages?.map(name => '/api/v1/product-images/' + value(name, photo))
}
function count(input: unknown): number | null {
  if (input == null) return null
  if (typeof input !== 'number' || !Number.isSafeInteger(input) || input < 0) throw new Error('库存无效')
  return input
}
function flag(input: unknown): boolean {
  if (typeof input !== 'boolean') throw new Error('商品状态无效')
  return input
}
function field(input: unknown) {
  return input == null ? null : value(input, /^.{0,200}$/u)
}
export function product(source: unknown): MallItem {
  const item = objectValue(source)
  const modern = 'designable' in item
  onlyFields(item, ['id','name','image','variants','price','summary','designable','salePrice','stock','category',
    'categoryId','brand','description','sku','originalPrice','featured','faceImages'])
  if (item.faceImages !== undefined && (!modern || !Array.isArray(item.faceImages) || !item.faceImages.length ||
    item.faceImages[0] !== item.image)) throw new Error('商品设计面资料无效')
  const sample = item.image === 'whistle' || item.image === 'shirt'
  if (!Array.isArray(item.variants) || (sample && !item.variants.length)) throw new Error('商品资料无效')
  return {
    id: value(item.id, numeric), name: value(item.name), image: modern && item.image === '' ? '' : sample ? value(item.image) : value(item.image, photo),
    ...(modern ? {
      faceImages: item.faceImages?.map(name => value(name, /^[a-f0-9]{64}[.]png$/)),
      designable: flag(item.designable), salePrice: item.salePrice === null ? null : value(item.salePrice, price),
      originalPrice: item.originalPrice == null ? null : value(item.originalPrice, price),
      categoryId: item.categoryId == null ? null : value(item.categoryId, numeric),
      category: field(item.category) ?? '', brand: field(item.brand) ?? '', sku: field(item.sku),
      stock: count(item.stock), featured: item.featured === undefined ? undefined : flag(item.featured),
      description: value(item.description ?? '', /^.{0,32000}$/su), summary: value(item.summary ?? '', /^.{0,2000}$/su),
    } : sample ? {} : { price: value(item.price, price), summary: value(item.summary, /^.{0,2000}$/su) }),
    variants: item.variants.map((input: unknown) => {
      const row = objectValue(input)
      onlyFields(row, ['id','label','image','price','soldOut','designable','name','sku','stock','color',
        'optionType','accessory','size','model'])
      const option = { id: value(row.id, numeric), label: value(row.label) }
      if (sample) return option
      if (typeof row.soldOut !== 'boolean') throw new Error('规格库存无效')
      return { ...option, price: modern && row.price === null ? null : value(row.price, price), soldOut: row.soldOut,
        ...(modern ? { designable: flag(row.designable), name: field(row.name) ?? '', stock: count(row.stock),
          color: field(row.color), optionType: field(row.optionType), accessory: field(row.accessory),
          sku: field(row.sku), size: field(row.size), model: field(row.model) } : {}),
        ...(row.image === undefined ? {} : { image: value(row.image, photo) }) }
    }),
  }
}
export async function catalog(q: string): Promise<MallItem[]> {
  const data = objectValue(await request<unknown>(await catalogMode() ? '/v2/products' : '/v1/mall/products', { query: { q } }))
  if (!Array.isArray(data.items)) throw new Error('商品目录无效')
  return data.items.map(product)
}
export async function detail(id: string): Promise<MallItem> {
  const item = product(await request<unknown>((await catalogMode() ? '/v2/products/' : '/v1/mall/products/') + value(id, numeric)))
  if (id !== item.id) throw new Error('商品编号不符')
  return item
}
export async function openMall(productId: string, variantId: string | null): Promise<MallContext> {
  if (variantId === null) {
    const item = await detail(productId)
    if (item.variants.length !== 1 && !(item.designable && !item.variants.length)) throw new ApiRequestError('invalid_request', '请选择规格', 400, null)
    variantId = item.variants[0]?.id ?? null
  }
  const enabled = await catalogMode()
  const result = objectValue(await request<unknown>(enabled ? '/v2/editing-contexts' : '/v1/mall/editing-contexts', { method: 'POST', body: { productId, variantId } }))
  const item = product(result.product)
  const context = parseEditingContext(result.context)
  if (item.id !== productId || result.variantId !== variantId || (variantId === null ? !item.designable || item.variants.length > 0 : !item.variants.some(v => v.id === variantId && v.designable !== false)) || (enabled ? context.product.productId !== productId : context.product.id !== 'synthetic-plane-v1')) throw new Error('规格或设计模板不符')
  return { product: item, variantId, context, contextId: enabled ? value(result.contextId, /^[a-f0-9-]{36}$/) : undefined }
}
export function mallError(error: unknown): string {
  const status = error instanceof ApiRequestError ? error.status : null
  switch (status) {
    case 410: return '商品已下架'
    case 409: return '暂未配置设计模板'
    case 404: return '未找到商品'
    case 504: return '商城查询超时，请重试'
    case 400: return '所选规格无效，请返回商品页选择规格'
    case 401: return '账号或口令不正确，或账号不可用'
    default: return '无法读取商城资料，请重试'
  }
}
export async function session(signal: AbortSignal, action: 'GET' | 'POST' | 'DELETE' = 'GET', body?: {identifier: string; password: string}, attempt?: string): Promise<SessionResult> {
  const data = objectValue(await request<unknown>('/v1/session', {
    signal, method: action, body, credentials: 'same-origin',
    headers: { 'X-Mall-Action': 'same-origin', ...(attempt ? { 'X-Mall-Attempt': attempt } : {}) },
    keepalive: action === 'DELETE' && !!attempt,
  }))
  const { status } = data
  if (status === 'authenticated') {
    onlyFields(data, ['status','id','name','membership'])
    const user = { status: 'authenticated' as const, id: value(data.id), name: value(data.name) }
    if (data.membership == null) return user
    const member = objectValue(data.membership)
    onlyFields(member, ['label','active','expiresOn'])
    const expiresOn = member.expiresOn === null ? null : value(member.expiresOn, /^\d{4}-\d{2}-\d{2}$/)
    return { ...user, membership: { label: value(member.label), active: flag(member.active), expiresOn } }
  }
  onlyFields(data, ['status'])
  if (status === 'unavailable' || status === 'guest' || status === 'expired') return { status }
  throw new Error('无法确认登录状态')
}
