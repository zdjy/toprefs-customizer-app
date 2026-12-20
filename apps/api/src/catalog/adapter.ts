import { ConflictException } from '@nestjs/common'
import type { MallItem } from '@toprefs-customizer/contracts'
import { objectValue } from '@toprefs-customizer/design-core'
import { eq, inArray } from 'drizzle-orm'
import { products } from './tables'

export const LOCAL_SOURCE = 'tmart-local'
export const PRACTICE_SOURCE = 'practice-draft'
export function catalogSource(practice = false) {
  return practice ? inArray(products.source, [LOCAL_SOURCE, PRACTICE_SOURCE]) : eq(products.source, LOCAL_SOURCE)
}
function text(value: unknown): string {
  if (typeof value !== 'string') throw new Error('invalid product field')
  return value.trim()
}
export function externalId(value: unknown): string {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) throw new Error('invalid ID')
  return String(value)
}
function money(value: unknown): string | null {
  if (value === null) return null
  if (typeof value !== 'string' || !/^\d+\.\d{2}$/.test(value)) throw new Error('invalid price')
  return value
}
function stock(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw new Error('invalid stock')
  return value
}
export function adaptSnapshot(item: MallItem, raw: unknown): MallItem {
  const row = objectValue(raw)
  const options = row.variants
  if (item.id !== row.id || !Array.isArray(options) || options.length !== item.variants.length) throw new Error('incomplete product')
  return {
    ...item, salePrice: item.price, originalPrice: null, stock: null, sku: null,
    brand: text(row.brand), category: text(row.category), categoryId: null, description: text(row.description),
    variants: item.variants.map((v, index) => {
      const source = objectValue(options[index])
      if (source.id !== v.id) throw new Error('variant mismatch')
      return { ...v, sku: text(source.sku ?? '') || null, stock: source.stock == null ? null : stock(source.stock),
        color: text(source.color) || null, accessory: text(source.accessory) || null,
        size: text(source.size) || null, model: text(source.model) || null, optionType: null }
    }),
  }
}

// Offline P03 resolver returns a verified local file reference or null on an image 404.
export function adaptTMart(summary: unknown, detail: unknown, resolve: (path: string) => string | null): MallItem {
  const list = objectValue(summary)
  const payload = objectValue(detail)
  const product = objectValue(payload.product)
  if (payload.ok !== true || !Array.isArray(payload.variants) || list.id !== product.id || typeof list.featured !== 'boolean') {
    throw new Error('incomplete TMart detail')
  }
  const image = (input: unknown) => input === null ? null : resolve(text(input))
  const seen = new Set<string>()
  const variants = payload.variants.map((input: unknown) => {
    const row = objectValue(input)
    const id = externalId(row.id)
    if (seen.has(id)) throw new Error('duplicate variant')
    seen.add(id)
    const color = text(row.color) || null
    const optionType = text(row.optionType) || null
    const accessory = text(row.accessory) || null
    const name = text(row.name)
    const label = name || [color, optionType, accessory].filter(Boolean).join(' / ') || '标准款'
    const count = stock(row.stock)
    const photo = image(row.imageUrl)
    return { id, name, label, color, optionType, accessory, price: money(row.price),
      sku: text(row.sku) || null, stock: count, soldOut: count === 0, ...(photo ? { image: photo } : {}) }
  })
  const labels = variants.map(v => v.label)
  for (const v of variants) {
    if (labels.indexOf(v.label) !== labels.lastIndexOf(v.label)) v.label += ' (#' + v.id + ')'
  }
  return { id: externalId(product.id), name: text(product.name), sku: text(product.sku) || null,
    categoryId: product.categoryId === null ? null : externalId(product.categoryId), category: text(product.category),
    brand: text(product.brand), summary: text(product.summary), description: text(product.description), featured: list.featured,
    originalPrice: money(product.originalPrice), salePrice: money(product.salePrice), stock: stock(product.stock),
    image: image(product.imageUrl) ?? '', variants }
}

export function project(version: { item: MallItem; templates: Record<string, unknown> }, v2: boolean, binding?: string | null): MallItem {
  const { item, templates } = version
  const salePrice = item.salePrice === undefined ? item.price : item.salePrice
  if (!v2) {
    if (!item.image || salePrice == null || binding === null || item.variants.some(v => v.price == null)) throw new ConflictException('请升级客户端')
    return { id: item.id, name: item.name, image: item.image, summary: item.summary, price: salePrice,
      variants: item.variants.map(({ id, label, image, price, soldOut }) => ({ id, label, image, price, soldOut })) }
  }
  const { price: _legacy, ...fields } = item
  const variants = item.variants.map(v => ({ ...v, designable: Boolean(templates[v.id]) }))
  return { ...fields, salePrice, variants,
    designable: variants.length ? variants.some(v => v.designable) : Boolean(templates.product) }
}

