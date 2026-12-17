import type { MallItem } from '@toprefs-customizer/contracts'
import { readFileSync, statSync } from 'node:fs'
import { objectValue, onlyFields } from '@toprefs-customizer/design-core'
import { SYNTHETIC_CONTEXT } from '../products/synthetic-products'

function text(value: unknown, pattern = /^.{1,60}$/u): string {
  if (typeof value !== 'string' || !pattern.test(value)) throw new Error('invalid field')
  return value
}

function unique(value: unknown, seen: Set<string>, pattern: RegExp): string {
  const id = text(value, pattern)
  if (seen.has(id)) throw new Error('duplicate')
  seen.add(id)
  return id
}

function rows<T>(data: unknown, parse: (value: Record<string, unknown>) => T): T[] {
  if (!Array.isArray(data) || !data.length) throw new Error('expected rows')
  return data.map((item: unknown) => parse(objectValue(item)))
}

export function loadMall(directory = 'fixtures/mock/mall', identityOnly = false, importing = false) {
  let location = 'accounts.json'
  const read = (name: string): unknown => {
    location = name
    return JSON.parse(readFileSync(`${directory}/${name}`, 'utf8')) as unknown
  }
  try {
    const ids = new Set<string>()
    const logins = new Set<string>()
    const accounts = rows(read('accounts.json'), row => {
      location = `accounts.json[${ids.size}]`
      onlyFields(row, ['id','login','name','state','membership'])
      return {
        id: unique(row.id, ids, /^[a-z0-9-]{1,32}$/), name: text(row.name),
        membership: row.membership,
        login: unique(row.login, logins, /^demo-[a-z0-9-]{1,32}$/),
        state: text(row.state, /^(normal|disabled|timeout|short)$/),
      }
    })
    if (identityOnly) return { accounts, catalog: [], snapshot: [] as MallItem[], images: new Map<string, string>() }
    const templates = objectValue(read('templates.json'))
    const unmatched = new Set(Object.keys(templates))
    const products = new Set<string>()
    const variants = new Set<string>()
    const numeric = /^[1-9]\d{0,15}$/
    const catalog = rows(read('catalog.json'), row => {
      location = `catalog.json[${products.size}]`
      onlyFields(row, ['id','name','image','state','variants'])
      const id = unique(row.id, products, numeric)
      const state = text(row.state, /^(listed|removed|unmapped|timeout)$/)
      const image = row.image
      if (image !== 'shirt' && image !== 'whistle') throw new Error('image')
      const item = { id, name: text(row.name), image: image as 'shirt' | 'whistle', variants: rows(row.variants, variant => {
        onlyFields(variant, ['id','color','optionType','accessory'])
        const variantId = unique(variant.id, variants, numeric)
        const label = [variant.color, variant.optionType, variant.accessory].map(v => text(v, /^.{0,30}$/u)).filter(Boolean).join(' ')
        const key = `${id}:${variantId}`
        if (state === 'listed') {
          if (templates[key] !== SYNTHETIC_CONTEXT.product.id) throw new Error('missing template')
          unmatched.delete(key)
        }
        return { id: variantId, label: label || '标准款' }
      }) }
      return { state, item }
    })
    location = 'templates.json'
    if (unmatched.size) throw new Error('unknown mapping')
    // 原回归样品仅按编号直达，快照独立维护规格映射。
    const mappings = objectValue(read('tmart/templates.json'))
    const pending = new Set(Object.keys(mappings))
    const images = new Map<string, string>()
    const price = /^[0-9]+[.][0-9]{2}$/
    function photo(input: unknown, expected: string): string {
      const name = text(input, /^[0-9]+-(main|variant-[0-9]+)[.](png|webp)$/)
      if (name.split('.')[0] !== expected) throw new Error('image mismatch')
      const path = `${directory}/tmart/images/${name}`
      if (!statSync(path).isFile()) throw new Error('missing image')
      images.set(name, path)
      return name
    }
    const snapshot = rows(read('tmart/catalog.json'), (row): MallItem => {
      location = `tmart/catalog.json[${products.size - catalog.length}]`
      onlyFields(row, ['id','name','brand','category','price','summary','description','shipping','image','variants'])
      const id = unique(row.id, products, numeric)
      const prefix = id.padStart(3, '0')
      const image = importing && row.image === null ? '' : photo(row.image, `${prefix}-main`)
      if (!Array.isArray(row.variants)) throw new Error('variants')
      const variantIds = new Set<string>()
      const options = row.variants.map((input: unknown) => {
        const v = objectValue(input)
        onlyFields(v, ['id','color','size','model','accessory','sku','price','original','stock','image'])
        const variantId = unique(v.id, variantIds, numeric)
        const key = `${id}:${variantId}`
        if (mappings[key] !== SYNTHETIC_CONTEXT.product.id) throw new Error('missing template')
        pending.delete(key)
        const label = [v.color, v.model, v.size, v.accessory]
          .map(part => text(part, /^.{0,30}$/u)).filter(Boolean).join(' / ')
        const unknownStock = importing && v.stock == null
        if (!unknownStock && (typeof v.stock !== 'number' || !Number.isSafeInteger(v.stock) || v.stock < 0)) {
          throw new Error('stock')
        }
        const picture = v.image === null ? {} : { image: photo(v.image, `${prefix}-variant-${variantId}`) }
        return { id: variantId, label: label || '标准款', price: importing && v.price === null ? null : text(v.price, price), soldOut: v.stock === 0, ...picture }
      })
      const labels = options.map(option => option.label)
      for (const option of options) {
        if (labels.indexOf(option.label) !== labels.lastIndexOf(option.label)) option.label += ` (#${option.id})`
      }
      return { id, name: text(row.name), image, price: importing && row.price === null ? null : text(row.price, price), summary: text(row.summary, /^.{0,2000}$/su), variants: options }
    })
    location = 'tmart/templates.json'
    if (pending.size) throw new Error('unknown mapping')
    return { accounts, catalog, snapshot, images }
  } catch {
    throw new Error(`商城模拟数据无效：${location}，请检查结构、编号及模板关联`)
  }
}
