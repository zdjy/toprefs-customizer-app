import { create, type GlyphPath } from 'fontkit'
export * from './geometry'
export * from './editor'
export * from './image-policy'

export const SAMPLE_FONT = {
  id: 'noto-sans-sc-400-technical',
  sha256: 'a3041811a78c361b1de50f953c805e0244951c21c5bd412f7232ef0d899af0da',
} as const
export const GENERATOR_VERSION = 'text-outline-1'
export type Matrix = [number, number, number, number, number, number]

export interface TextLayer {
  id: string
  text: string
  fontId: typeof SAMPLE_FONT.id
  fontSizeMm: number
  paragraphSpacingPct?: number
  letterSpacingPct?: number
  slantDeg?: number
  curveDeg?: number
  xMm: number
  yMm: number
  rotationDeg: number
  flipX: boolean
  flipY: boolean
  opacity: number
  color: string
}

export interface DesignDocument {
  schemaVersion: 1
  widthMm: number
  heightMm: number
  layers: TextLayer[]
}

export interface OutlineGlyph {
  path: string
  matrix: Matrix
  color: string
  opacity: number
}

export interface OutlineLayout {
  glyphs: OutlineGlyph[]
  characterCount: number
  widthPx: number
  heightPx: number
}

export const DESIGN_ERROR_MESSAGES: Record<string, string> = {
  invalid_document: '文档格式、版本、尺寸或文字数量不合法，请检查输入',
  missing_glyph: '样例字体缺少所需字符，请修改文字；不会替换字体',
  unsupported_text: '当前技术样例仅支持横排中英文、数字和标点，不支持此字符或字体特性',
  outside_region: '文字完整轮廓超出区域，请调整位置、字号或旋转',
}

export class DesignInputError extends Error {
  constructor(readonly code: 'invalid_document' | 'missing_glyph' | 'unsupported_text' | 'outside_region') {
    super(DESIGN_ERROR_MESSAGES[code])
    this.name = 'DesignInputError'
  }
}

export function normalizeText(text: string): string {
  return text.replace(/\r\n?/g, '\n')
}

export function countCharacters(text: string): number {
  return Array.from(normalizeText(text)).length
}

function record(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new DesignInputError('invalid_document')
  }
  return value as Record<string, unknown>
}

function fields(value: Record<string, unknown>, allowed: string[]): void {
  if (Object.keys(value).some(key => !allowed.includes(key))) {
    throw new DesignInputError('invalid_document')
  }
}

function number(value: unknown, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
    throw new DesignInputError('invalid_document')
  }
  return value
}

function boolean(value: unknown): boolean {
  if (typeof value !== 'boolean') {
    throw new DesignInputError('invalid_document')
  }
  return value
}

function identifier(value: unknown): string {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9_-]{1,40}$/.test(value)) {
    throw new DesignInputError('invalid_document')
  }
  return value
}

export const textAdjustmentLimits = {
  paragraphSpacingPct: { min: -20, max: 200 },
  letterSpacingPct: { min: -10, max: 100 },
  slantDeg: { min: -30, max: 30 },
  curveDeg: { min: -180, max: 180 },
} as const
export type TextAdjustment = keyof typeof textAdjustmentLimits
const adjustmentKeys = Object.keys(textAdjustmentLimits) as TextAdjustment[]

/** 技术检查预算：最多 200mm 正方形、20 层、每层 100 码点；不是商品尺寸上限。 */
export function parseTextLayer(inputLayer: unknown, schemaVersion: 1 | 2): TextLayer {
  // Only the editor validates the transformed glyphs against a region after parsing.
  const minPosition = schemaVersion === 2 ? -200 : 0
  const layer = record(inputLayer)
  fields(layer, [
    'id', 'text', 'fontId', 'fontSizeMm', 'xMm', 'yMm',
    'rotationDeg', 'flipX', 'flipY', 'opacity', 'color',
    ...(schemaVersion === 2 ? adjustmentKeys : []),
  ])
  const adjustments: Partial<Record<TextAdjustment, number>> = {}
  for (const key of adjustmentKeys) {
    if (layer[key] === undefined) continue
    const { min, max } = textAdjustmentLimits[key]
    const value = number(layer[key], min, max)
    if (!Number.isInteger(value)) throw new DesignInputError('invalid_document')
    if (value) adjustments[key] = value
  }
  if (
    typeof layer.text !== 'string' ||
    countCharacters(layer.text) > 100 ||
    !layer.text.trim() ||
    layer.fontId !== SAMPLE_FONT.id ||
    typeof layer.color !== 'string' ||
    !/^#[0-9a-f]{6}$/i.test(layer.color)
  ) {
    throw new DesignInputError('invalid_document')
  }
  return {
    id: identifier(layer.id),
    text: normalizeText(layer.text),
    fontId: SAMPLE_FONT.id,
    fontSizeMm: number(layer.fontSizeMm, 0.5, 40),
    ...adjustments,
    xMm: number(layer.xMm, minPosition, 200),
    yMm: number(layer.yMm, minPosition, 200),
    rotationDeg: number(layer.rotationDeg, -180, 180),
    flipX: boolean(layer.flipX),
    flipY: boolean(layer.flipY),
    opacity: number(layer.opacity, 0, 1),
    color: layer.color,
  }
}

export function parseDesignDocument(input: unknown): DesignDocument {
  const document = record(input)
  fields(document, ['schemaVersion', 'widthMm', 'heightMm', 'layers'])
  if (
    document.schemaVersion !== 1 ||
    !Array.isArray(document.layers) ||
    document.layers.length < 1 ||
    document.layers.length > 20
  ) {
    throw new DesignInputError('invalid_document')
  }

  const layers = document.layers.map(inputLayer => parseTextLayer(inputLayer, 1))
  if (new Set(layers.map(layer => layer.id)).size !== layers.length) {
    throw new DesignInputError('invalid_document')
  }
  return {
    schemaVersion: 1,
    widthMm: number(document.widthMm, 1, 200),
    heightMm: number(document.heightMm, 1, 200),
    layers,
  }
}

export function sampleDocument(text = '鼎裁 Ab12\n号码 08'): DesignDocument {
  return {
    schemaVersion: 1,
    widthMm: 80,
    heightMm: 50,
    layers: [{
      id: 'sample-text',
      text,
      fontId: SAMPLE_FONT.id,
      fontSizeMm: 6,
      xMm: 12,
      yMm: 10,
      rotationDeg: 0,
      flipX: false,
      flipY: false,
      opacity: 0.8,
      color: '#164e63',
    }],
  }
}

export function multiply(a: Matrix, b: Matrix): Matrix {
  return [
    a[0] * b[0] + a[2] * b[1],
    a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3],
    a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4],
    a[1] * b[4] + a[3] * b[5] + a[5],
  ]
}

export interface TextOutline {
  glyphs: OutlineGlyph[]
  curves: { x: number; y: number }[][]
  widthMm: number
  heightMm: number
}

const fontCache = new WeakMap<Uint8Array, ReturnType<typeof create>>()

interface PositionedGlyph {
  path: string
  shape: GlyphPath
  pivot: number
  matrix: Matrix
}

function lineBounds(glyphs: PositionedGlyph[]) {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const glyph of glyphs) {
    const bounds = glyph.shape.transform(...glyph.matrix).bbox
    minX = Math.min(minX, bounds.minX)
    maxX = Math.max(maxX, bounds.maxX)
    minY = Math.min(minY, bounds.minY)
    maxY = Math.max(maxY, bounds.maxY)
  }
  return { minX, minY, maxX, maxY }
}

// Bend the centre line, so upright and inverted arcs have the same spacing.
function bendGlyphs(glyphs: PositionedGlyph[], advance: number, middleY: number, degrees: number) {
  const radius = advance / (degrees * Math.PI / 180)
  for (const glyph of glyphs) {
    const angle = (glyph.pivot - advance / 2) / radius
    const cos = Math.cos(angle)
    const sin = Math.sin(angle)
    const x = glyph.matrix[4] - glyph.pivot
    const y = glyph.matrix[5] - middleY
    glyph.matrix = [
      cos, sin, sin + cos * glyph.matrix[2], -cos + sin * glyph.matrix[2],
      radius * sin + cos * x - sin * y,
      radius * (1 - cos) + sin * x + cos * y,
    ]
  }
}

/** Shared shaping, without a region policy. Callers must validate the complete resulting geometry. */
export function layoutTextLayer(layer: TextLayer, bytes: Uint8Array): TextOutline {
  let font = fontCache.get(bytes)
  if (!font) {
    font = create(bytes).getVariation({ wght: 400 })
    fontCache.set(bytes, font)
  }
  const glyphs: OutlineGlyph[] = []
  const curves: TextOutline['curves'] = []
  {
    // T02 只验证此字体覆盖的横排中英文数字；拒绝双向/竖排/彩色字形等未经验证的特性。
    if (/[^\p{Script=Han}\p{Script=Latin}\p{Number}\p{Punctuation}\p{Mark} \n]/u.test(layer.text)) {
      throw new DesignInputError('unsupported_text')
    }
    for (const character of layer.text.replace(/\n/g, '')) {
      if (!font.hasGlyphForCodePoint(character.codePointAt(0)!)) {
        throw new DesignInputError('missing_glyph')
      }
    }

    const scale = layer.fontSizeMm / font.unitsPerEm
    const positioned: PositionedGlyph[] = []
    let minX = Infinity
    let minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity

    const spacing = (layer.letterSpacingPct ?? 0) * font.unitsPerEm / 100
    const lineHeight = font.ascent - font.descent + font.lineGap + (layer.paragraphSpacingPct ?? 0) * font.unitsPerEm / 100
    const shear = Math.tan((layer.slantDeg ?? 0) * Math.PI / 180)
    if (lineHeight <= 0) throw new DesignInputError('invalid_document')
    const lines = layer.text.split('\n')
    let extraGap = 0
    let previousBottom = 0
    lines.forEach((line, lineIndex) => {
      const run = font.layout(line)
      const row: PositionedGlyph[] = []
      let penX = 0
      let penY = 0
      let pivot = 0
      let groups = 0
      const visiblePivots = new Set<number>()
      run.glyphs.forEach((glyph, index) => {
        if (glyph.id === 0) throw new DesignInputError('missing_glyph')
        const position = run.positions[index]
        // Insert tracking before each new group. A mark keeps its base glyph's pivot.
        if (position.xAdvance) {
          if (groups > 0) penX += spacing
          groups += 1
          pivot = penX + position.xAdvance / 2
        }
        const x = penX + position.xOffset
        const y = -penY - position.yOffset
        const outline = glyph.path.toSVG()
        if (outline) {
          visiblePivots.add(pivot)
          row.push({ path: outline, shape: glyph.path, pivot, matrix: [1, 0, shear, -1, x - shear * y, y] })
        }
        penX += position.xAdvance
        penY += position.yAdvance
      })
      if (!row.length) return
      const straight = lineBounds(row)
      let bounds = straight
      // Existing single-line designs bend separate mark outlines with their base.
      const canBend = lines.length === 1 ? row.length > 1 : visiblePivots.size > 1
      if (layer.curveDeg && canBend) {
        if (penX <= 0) throw new DesignInputError('invalid_document')
        const midline = (straight.minY + straight.maxY) / 2
        bendGlyphs(row, penX, midline, layer.curveDeg)
        // The arc is pivot-relative. Restore the line origin before combining rows.
        if (lines.length > 1) {
          for (const glyph of row) {
            glyph.matrix[4] += penX / 2
            glyph.matrix[5] += midline
          }
        }
        bounds = lineBounds(row)
      }
      // Keep the original baseline interval plus only the facing arc overhangs.
      if (positioned.length) extraGap += previousBottom + Math.max(0, straight.minY - bounds.minY)
      previousBottom = Math.max(0, bounds.maxY - straight.maxY)
      const baseline = lineIndex * lineHeight + extraGap
      for (const glyph of row) glyph.matrix[5] += baseline
      positioned.push(...row)
      minX = Math.min(minX, bounds.minX)
      maxX = Math.max(maxX, bounds.maxX)
      minY = Math.min(minY, bounds.minY + baseline)
      maxY = Math.max(maxY, bounds.maxY + baseline)
    })
    if (!positioned.length) {
      throw new DesignInputError('invalid_document')
    }

    const width = (maxX - minX) * scale
    const height = (maxY - minY) * scale
    const angle = layer.rotationDeg * Math.PI / 180
    const cos = Math.cos(angle)
    const sin = Math.sin(angle)
    const rotation: Matrix = [cos, sin, -sin, cos, layer.xMm + width / 2, layer.yMm + height / 2]
    const transform = multiply(rotation, [layer.flipX ? -1 : 1, 0, 0, layer.flipY ? -1 : 1, 0, 0])

    for (const glyph of positioned) {
      const [a, b, c, d, x, y] = glyph.matrix
      const glyphTransform: Matrix = [
        a * scale, b * scale, c * scale, d * scale,
        (x - minX) * scale - width / 2,
        (y - minY) * scale - height / 2,
      ]
      const matrix = multiply(transform, glyphTransform)
      glyphs.push({ path: glyph.path, matrix, color: layer.color, opacity: layer.opacity })
      let cursor = { x: 0, y: 0 }
      let start = cursor
      for (const command of glyph.shape.commands) {
        const points: { x: number; y: number }[] = []
        for (let index = 0; index < command.args.length; index += 2) {
          const x = command.args[index]
          const y = command.args[index + 1]
          points.push({ x: matrix[0] * x + matrix[2] * y + matrix[4], y: matrix[1] * x + matrix[3] * y + matrix[5] })
        }
        if (command.command === 'moveTo') {
          cursor = points[0]
          start = cursor
        } else if (command.command === 'closePath') {
          curves.push([cursor, start])
          cursor = start
        } else {
          curves.push([cursor, ...points])
          cursor = points[points.length - 1]
        }
      }
    }
    return { glyphs, curves, widthMm: width, heightMm: height }
  }
}

export function layoutDocument(document: DesignDocument, bytes: Uint8Array): OutlineLayout {
  const glyphs: OutlineGlyph[] = []
  for (const layer of document.layers) {
    const outline = layoutTextLayer(layer, bytes)
    // The technical rectangular document retains its existing conservative visible bounding-box policy.
    const angle = layer.rotationDeg * Math.PI / 180
    const cos = Math.cos(angle)
    const sin = Math.sin(angle)
    for (const x of [-outline.widthMm / 2, outline.widthMm / 2]) {
      for (const y of [-outline.heightMm / 2, outline.heightMm / 2]) {
        const px = layer.xMm + outline.widthMm / 2 + cos * x - sin * y
        const py = layer.yMm + outline.heightMm / 2 + sin * x + cos * y
        if (px < 0 || py < 0 || px > document.widthMm || py > document.heightMm) throw new DesignInputError('outside_region')
      }
    }
    glyphs.push(...outline.glyphs)
  }
  return {
    glyphs,
    characterCount: document.layers.reduce((count, layer) => count + countCharacters(layer.text), 0),
    widthPx: Math.ceil(document.widthMm / 25.4 * 300),
    heightPx: Math.ceil(document.heightMm / 25.4 * 300),
  }
}

/** 仅输出受校验文档和字体产生的路径；不接收客户 SVG。 */
export function outlineSvg(document: DesignDocument, layout: OutlineLayout): string {
  const paths = layout.glyphs.map(glyph =>
    `<path d="${glyph.path}" transform="matrix(${glyph.matrix.join(' ')})" fill="${glyph.color}" fill-opacity="${glyph.opacity}"/>`,
  ).join('')
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${layout.widthPx}" height="${layout.heightPx}" viewBox="0 0 ${document.widthMm} ${document.heightMm}">${paths}</svg>`
}
