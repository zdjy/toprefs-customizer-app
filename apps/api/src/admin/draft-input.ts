import { BadRequestException, ConflictException } from '@nestjs/common'
import { createHash } from 'node:crypto'
import { objectValue, onlyFields, parseEditingContext } from '@toprefs-customizer/design-core'
import type { DraftPurpose, ProductDraft } from '@toprefs-customizer/contracts'
import type { Point } from '@toprefs-customizer/design-core'
import { identifier } from '../designs/identifier'
import { SYNTHETIC_CONTEXT } from '../products/synthetic-products'

export function digest(value: Buffer | string) {
  return createHash('sha256').update(value).digest('hex')
}
export class DraftConflict extends ConflictException {
  constructor(readonly currentRevision: number) { super('revision_conflict') }
}
export class DraftError extends BadRequestException {
  constructor(readonly field: string, readonly safeMessage: string) { super('invalid_draft') }
}
export function fields(input: unknown, keys: string[]) {
  try {
    const row = objectValue(input)
    onlyFields(row, keys)
    if (Object.keys(row).length !== keys.length) throw new BadRequestException()
    return row
  } catch { throw new BadRequestException() }
}
export function revisionNumber(value: unknown, minimum = 1) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < minimum || value >= 2147483647) throw new BadRequestException()
  return value
}
function label(value: unknown, key: string) {
  if (typeof value !== 'string' || !value.trim() || value.length > 100) throw new DraftError(key, '请填写 1 至 100 个字符')
  return value.trim()
}
export function template(): ProductDraft {
  const { faces, palette } = SYNTHETIC_CONTEXT.product
  return { name: '', style: '平面练习板', specifications: ['标准款'], display: 'all', faces, palette, assets: [] }
}
export function purpose(value: unknown): DraftPurpose {
  if (value === 'template' || value === 'region' || value === 'palette' || value === 'preview') return value
  throw new DraftError('assets', '请选择素材用途')
}
function cross(start: Point, end: Point, point: Point) {
  return (end.x - start.x) * (point.y - start.y) - (end.y - start.y) * (point.x - start.x)
}
function simple(points: Point[]) {
  const size = points.length
  if (new Set(points.map(point => [point.x, point.y].join())).size !== size) return false
  return points.every((start, index) => {
    const end = points[(index + 1) % size]
    const previous = points[(index + size - 1) % size]
    if (!cross(previous, start, end) && (previous.x - start.x) * (end.x - start.x) + (previous.y - start.y) * (end.y - start.y) > 0) return false
    return points.every((other, offset) => {
      if (offset <= index + 1 || (index === 0 && offset === size - 1)) return true
      const last = points[(offset + 1) % size]
      if (cross(start, end, other) * cross(start, end, last) > 0 || cross(other, last, start) * cross(other, last, end) > 0) return true
      return (['x', 'y'] as const).some(axis => Math.max(Math.min(start[axis], end[axis]), Math.min(other[axis], last[axis])) >
        Math.min(Math.max(start[axis], end[axis]), Math.max(other[axis], last[axis])))
    })
  })
}
function geometry(raw: Record<string, unknown>) {
  const { product, policy } = SYNTHETIC_CONTEXT
  const palette = raw.palette
  if (!Array.isArray(palette) || !palette.length || palette.length > 12 || palette.some(color => typeof color !== 'string' || !/^#[a-f0-9]{6}$/i.test(color))) {
    throw new DraftError('palette', '请配置 1 至 12 个六位色值')
  }
  if (!Array.isArray(raw.faces) || !raw.faces.length || raw.faces.length > 8) throw new DraftError('faces', '请配置 1 至 8 个设计面')
  const regionIds = new Set<string>()
  const faceIds = new Set<string>()
  const faces = raw.faces.map((value: unknown, index: number) => {
    const key = 'faces.' + index
    const face = fields(value, ['id', 'name', 'regions'])
    if (!Array.isArray(face.regions) || !face.regions.length || face.regions.length > 8 || typeof face.id !== 'string' || faceIds.has(face.id)) {
      throw new DraftError(key, '请检查设计面编号和区域数量')
    }
    faceIds.add(face.id)
    const name = label(face.name, key + '.name')
    const regions = face.regions.map((region: unknown, position: number) => {
      const field = key + '.regions.' + position
      try {
        const parsed = parseEditingContext({ product: { ...product, faces: [{ ...face, regions: [region] }] }, policy }).product.faces[0].regions[0]
        if (regionIds.has(parsed.id) || !parsed.name.trim()) throw new DraftError(field, '区域编号重复或缺少名称')
        if (!simple(parsed.polygon)) throw new DraftError(field + '.polygon', '轮廓不能自交、重叠或退化')
        regionIds.add(parsed.id)
        return parsed
      } catch (error) {
        if (error instanceof DraftError) throw error
        throw new DraftError(field, '请检查区域名称、毫米尺寸与轮廓坐标')
      }
    })
    return { id: face.id, name, regions }
  })
  return { faces, palette: palette.map(color => String(color).toLowerCase()), regionIds, faceIds }
}
export function parseDraft(input: unknown): ProductDraft {
  const raw = fields(input, Object.keys(template()))
  const name = label(raw.name, 'name')
  const style = label(raw.style, 'style')
  const { display } = raw
  if (display !== 'all' && display !== 'single') throw new DraftError('display', '请选择展示方式')
  if (!Array.isArray(raw.specifications) || !raw.specifications.length || raw.specifications.length > 12) throw new DraftError('specifications', '请填写 1 至 12 个规格')
  const specifications = raw.specifications.map(value => label(value, 'specifications'))
  if (new Set(specifications).size !== specifications.length) throw new DraftError('specifications', '规格名称不能重复')
  const { faces, palette, regionIds, faceIds } = geometry(raw)
  if (!Array.isArray(raw.assets) || raw.assets.length > 12) throw new DraftError('assets', '最多绑定 12 个素材')
  const slots = new Set<string>()
  const assets = raw.assets.map((value: unknown) => {
    const asset = fields(value, ['id', 'purpose', 'target', 'digest'])
    const use = purpose(asset.purpose)
    const target = label(asset.target, 'assets')
    const valid = use === 'palette' ? target === 'product' : (use === 'region' ? regionIds : faceIds).has(target)
    const key = use + ':' + target
    if (!valid || slots.has(key) || typeof asset.digest !== 'string' || !/^[a-f0-9]{64}$/.test(asset.digest)) throw new DraftError('assets', '请检查素材用途、归属和摘要')
    slots.add(key)
    return { id: identifier(asset.id), purpose: use, target, digest: asset.digest }
  })
  return { name, style, specifications, display, faces, palette, assets }
}
