import { countCharacters, layoutTextLayer, normalizeText, parseTextLayer, SAMPLE_FONT, type TextLayer, type TextOutline } from './index'
import { curveWithin, polygonWithin, rectanglePoints, type Point } from './geometry'

export interface ImageLayer {
  kind: 'image'
  id: string
  assetId: string
  xMm: number
  yMm: number
  widthMm: number
  heightMm: number
  rotationDeg: number
  flipX: boolean
  flipY: boolean
  opacity: number
}
export type EditorLayer = (TextLayer & { kind: 'text' }) | ImageLayer
export interface DesignRegion { id: string; name: string; widthMm: number; heightMm: number; polygon: Point[] }
export interface DesignFace { id: string; name: string; regions: DesignRegion[] }
export interface ProductVersion {
  id: string
  productId: string
  name: string
  synthetic: true
  faces: DesignFace[]
  palette: string[]
}
export interface EditingPolicy { id: string; maxLayersPerRegion: number; maxCharactersPerLayer: number }
export interface EditingContext { product: ProductVersion; policy: EditingPolicy }
export interface EditorDocument {
  schemaVersion: 2
  productVersionId: string
  color: string
  regions: { regionId: string; layers: EditorLayer[] }[]
}
export function editingLimitIssues(context: EditingContext, document: EditorDocument) {
  const issues: { regionId: string; layerId: string | null; label: string; message: string }[] = []
  const policy = context.policy
  for (const face of context.product.faces) {
    for (const area of face.regions) {
      const contents = document.regions.find(item => item.regionId === area.id)?.layers ?? []
      const label = `${face.name} · ${area.name}`
      if (contents.length > policy.maxLayersPerRegion) {
        issues.push({ regionId: area.id, layerId: null, label,
          message: `图层 ${contents.length} / ${policy.maxLayersPerRegion}，请减少 ${contents.length - policy.maxLayersPerRegion} 层` })
      }
      contents.forEach((layer, index) => {
        if (layer.kind !== 'text') return
        const characters = countCharacters(layer.text)
        if (characters > policy.maxCharactersPerLayer) {
          issues.push({ regionId: area.id, layerId: layer.id, label: `${label} · 文字图层 ${index + 1}`,
            message: `文字 ${characters} / ${policy.maxCharactersPerLayer} 字，请删减 ${characters - policy.maxCharactersPerLayer} 字` })
        }
      })
    }
  }
  return issues
}

export class EditorPolicyError extends Error {
  constructor(message: string) { super(message); this.name = 'EditorPolicyError' }
}
export function objectValue(input: unknown): Record<string, unknown> {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) throw new EditorPolicyError('编辑数据格式不合法，请重新打开合成模板')
  return input as Record<string, unknown>
}
export function onlyFields(value: Record<string, unknown>, fields: string[]): void {
  if (Object.keys(value).some(key => !fields.includes(key))) throw new EditorPolicyError('编辑数据包含不支持的字段')
}
function positive(value: unknown, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0 || value > max) throw new EditorPolicyError('尺寸或编辑上限不合法')
  return value
}
function id(value: unknown): string {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9_-]{1,40}$/.test(value)) throw new EditorPolicyError('编辑编号不合法')
  return value
}
function name(value: unknown): string {
  if (typeof value !== 'string' || !value || value.length > 100) throw new EditorPolicyError('模板名称不合法')
  return value
}
function color(value: unknown): string {
  if (typeof value !== 'string' || !/^#[0-9a-f]{6}$/i.test(value)) throw new EditorPolicyError('颜色格式不合法')
  return value
}
export function parseEditingContext(input: unknown): EditingContext {
  const context = objectValue(input)
  onlyFields(context, ['product', 'policy'])
  const product = objectValue(context.product)
  onlyFields(product, ['id', 'productId', 'name', 'synthetic', 'faces', 'palette'])
  if (product.synthetic !== true || !Array.isArray(product.faces) || product.faces.length < 1 || product.faces.length > 8 || !Array.isArray(product.palette) || product.palette.length < 1 || product.palette.length > 12) throw new EditorPolicyError('不是可用的合成模板')
  const faces = product.faces.map((inputFace: unknown): DesignFace => {
    const face = objectValue(inputFace)
    onlyFields(face, ['id', 'name', 'regions'])
    if (!Array.isArray(face.regions) || !face.regions.length || face.regions.length > 8) throw new EditorPolicyError('模板区域不合法')
    return { id: id(face.id), name: name(face.name), regions: face.regions.map((inputRegion: unknown): DesignRegion => {
      const region = objectValue(inputRegion)
      onlyFields(region, ['id', 'name', 'widthMm', 'heightMm', 'polygon'])
      const widthMm = positive(region.widthMm, 200)
      const heightMm = positive(region.heightMm, 200)
      if (!Array.isArray(region.polygon) || region.polygon.length < 3 || region.polygon.length > 32) throw new EditorPolicyError('区域轮廓不合法')
      const polygon = region.polygon.map((inputPoint: unknown): Point => {
        const point = objectValue(inputPoint)
        onlyFields(point, ['x', 'y'])
        if (typeof point.x !== 'number' || typeof point.y !== 'number' || !Number.isFinite(point.x) || !Number.isFinite(point.y) || point.x < 0 || point.x > widthMm || point.y < 0 || point.y > heightMm) throw new EditorPolicyError('区域坐标不合法')
        return { x: point.x, y: point.y }
      })
      return { id: id(region.id), name: name(region.name), widthMm, heightMm, polygon }
    }) }
  })
  const regionIds = faces.flatMap(face => face.regions.map(region => region.id))
  if (new Set(regionIds).size !== regionIds.length || new Set(faces.map(face => face.id)).size !== faces.length) throw new EditorPolicyError('模板编号重复')
  const policy = objectValue(context.policy)
  onlyFields(policy, ['id', 'maxLayersPerRegion', 'maxCharactersPerLayer'])
  const maxLayersPerRegion = positive(policy.maxLayersPerRegion, 20)
  const maxCharactersPerLayer = positive(policy.maxCharactersPerLayer, 100)
  if (!Number.isInteger(maxLayersPerRegion) || !Number.isInteger(maxCharactersPerLayer)) throw new EditorPolicyError('编辑上限不合法')
  return { product: { id: id(product.id), productId: id(product.productId), name: name(product.name), synthetic: true, faces, palette: product.palette.map(color) }, policy: { id: id(policy.id), maxLayersPerRegion, maxCharactersPerLayer } }
}
export function emptyEditorDocument(context: EditingContext): EditorDocument {
  return { schemaVersion: 2, productVersionId: context.product.id, color: context.product.palette[0], regions: context.product.faces.flatMap(face => face.regions.map(region => ({ regionId: region.id, layers: [] }))) }
}
export interface LayerGeometry { widthMm: number; heightMm: number; outline: TextOutline | null }
export function layerGeometry(layer: EditorLayer, font: Uint8Array): LayerGeometry {
  if (layer.kind === 'image') return { widthMm: layer.widthMm, heightMm: layer.heightMm, outline: null }
  const outline = layoutTextLayer(layer, font)
  return { widthMm: outline.widthMm, heightMm: outline.heightMm, outline }
}
// The unrotated origin can lie outside the region. Keep the template's 200 mm safety bound.
function isEditorPosition(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= 200
}
export function assertLayerWithin(layer: EditorLayer, region: DesignRegion, font: Uint8Array): LayerGeometry {
  if (!isEditorPosition(layer.xMm) || !isEditorPosition(layer.yMm)) throw new EditorPolicyError('图层位置不合法')
  const geometry = layerGeometry(layer, font)
  const legal = geometry.outline
    ? geometry.outline.curves.every(curve => curveWithin(curve, region.polygon))
    : polygonWithin(rectanglePoints(layer.xMm, layer.yMm, geometry.widthMm, geometry.heightMm, layer.rotationDeg), region.polygon)
  if (!legal) throw new EditorPolicyError('完整图文超出区域，请调整位置、尺寸或旋转；已保留上次合法结果')
  return geometry
}
export function parseEditorDocument(input: unknown, context: EditingContext, font: Uint8Array): EditorDocument {
  const document = objectValue(input)
  onlyFields(document, ['schemaVersion', 'productVersionId', 'color', 'regions'])
  const definitions = context.product.faces.flatMap(face => face.regions)
  if (document.schemaVersion !== 2 || document.productVersionId !== context.product.id || !context.product.palette.includes(String(document.color)) || !Array.isArray(document.regions) || document.regions.length !== definitions.length) throw new EditorPolicyError('文档版本、配色或区域不匹配')
  const allIds = new Set<string>()
  const regions = document.regions.map((inputRegion: unknown) => {
    const region = objectValue(inputRegion)
    onlyFields(region, ['regionId', 'layers'])
    const definition = definitions.find(value => value.id === region.regionId)
    if (!definition || !Array.isArray(region.layers)) throw new EditorPolicyError('设计区域不匹配')
    if (region.layers.length > context.policy.maxLayersPerRegion) throw new EditorPolicyError(`每区域最多${context.policy.maxLayersPerRegion}个图层，请删除多余图层`)
    const layers = region.layers.map((inputLayer: unknown): EditorLayer => {
      const value = objectValue(inputLayer)
      let layer: EditorLayer
      if (value.kind === 'text') {
        if (typeof value.text !== 'string' || countCharacters(value.text) > context.policy.maxCharactersPerLayer) throw new EditorPolicyError(`每文字层最多${context.policy.maxCharactersPerLayer}个字符，请调整文字；不会截断`)
        const { kind: _kind, ...text } = value
        layer = { ...parseTextLayer(text, 2), kind: 'text' }
      } else if (value.kind === 'image') {
        onlyFields(value, ['kind', 'id', 'assetId', 'xMm', 'yMm', 'widthMm', 'heightMm', 'rotationDeg', 'flipX', 'flipY', 'opacity'])
        if (
          !isEditorPosition(value.xMm) || !isEditorPosition(value.yMm) ||
          typeof value.rotationDeg !== 'number' || !Number.isFinite(value.rotationDeg) || value.rotationDeg < -180 || value.rotationDeg > 180 ||
          typeof value.flipX !== 'boolean' || typeof value.flipY !== 'boolean' ||
          typeof value.opacity !== 'number' || !Number.isFinite(value.opacity) || value.opacity < 0 || value.opacity > 1
        ) throw new EditorPolicyError('图片变换不合法')
        layer = { kind: 'image', id: id(value.id), assetId: id(value.assetId), xMm: value.xMm, yMm: value.yMm, widthMm: positive(value.widthMm, 200), heightMm: positive(value.heightMm, 200), rotationDeg: value.rotationDeg, flipX: value.flipX, flipY: value.flipY, opacity: value.opacity }
      } else throw new EditorPolicyError('图层类型不合法')
      if (allIds.has(layer.id)) throw new EditorPolicyError('图层编号重复')
      allIds.add(layer.id)
      assertLayerWithin(layer, definition, font)
      return layer
    })
    return { regionId: definition.id, layers }
  })
  if (new Set(regions.map(region => region.regionId)).size !== definitions.length) throw new EditorPolicyError('设计区域重复或缺失')
  return { schemaVersion: 2, productVersionId: context.product.id, color: color(document.color), regions }
}

export function newTextLayer(id: string): EditorLayer {
  return { kind: 'text', id, text: normalizeText('鼎裁 08'), fontId: SAMPLE_FONT.id, fontSizeMm: 6, xMm: 5, yMm: 5, rotationDeg: 0, flipX: false, flipY: false, opacity: 1, color: '#171717' }
}

export type Alignment = 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom'
export type EditAction =
  | { kind: 'color' }
  | { kind: 'add' | 'duplicate' | 'remove' | 'reorder' | 'edit' | Alignment; regionId: string; layerId: string }

export interface HistoryStep {
  readonly action: EditAction
  readonly before: EditorDocument
  readonly after: EditorDocument
}

/** Adjacent steps share snapshots. Only the current document participates in saving. */
export class DesignHistory {
  private timeline: HistoryStep[] = []
  private cursor = 0
  constructor(private initial: EditorDocument) {}

  get current(): EditorDocument { return this.timeline[this.cursor - 1]?.after ?? this.initial }
  get steps(): readonly HistoryStep[] { return this.timeline }
  get undoCount(): number { return this.cursor }
  get redoCount(): number { return this.timeline.length - this.cursor }

  commit(next: EditorDocument, action: EditAction): void {
    const before = this.current
    if (JSON.stringify(before) === JSON.stringify(next)) return
    const step = { before, after: structuredClone(next), action }
    this.timeline.splice(this.cursor, this.redoCount, step)
    if (this.timeline.length > 50) this.initial = this.timeline.shift()!.after
    this.cursor = this.timeline.length
  }

  undo(): void { if (this.undoCount) this.cursor-- }
  redo(): void { if (this.redoCount) this.cursor++ }

  assetIds(): Set<string> {
    const snapshots = [this.initial, ...this.timeline.map(step => step.after)]
    return new Set(snapshots.flatMap(document => document.regions.flatMap(region => region.layers.flatMap(layer => layer.kind === 'image' ? [layer.assetId] : []))))
  }
}
