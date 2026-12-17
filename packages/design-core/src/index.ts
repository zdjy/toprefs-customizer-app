import { create } from 'fontkit'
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

/** 技术检查预算：最多 200mm 正方形、20 层、每层 100 码点；不是商品尺寸上限。 */
export function parseTextLayer(inputLayer: unknown, schemaVersion: 1 | 2): TextLayer {
  // Only the editor validates the transformed glyphs against a region after parsing.
  const minPosition = schemaVersion === 2 ? -200 : 0
  const layer = record(inputLayer)
  fields(layer, [
    'id', 'text', 'fontId', 'fontSizeMm', 'xMm', 'yMm',
    'rotationDeg', 'flipX', 'flipY', 'opacity', 'color',
  ])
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
    const positioned: { path: string; commands: import('fontkit').PathCommand[]; x: number; y: number }[] = []
    let minX = Infinity
    let minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity

    layer.text.split('\n').forEach((line, lineIndex) => {
      const run = font.layout(line)
      let penX = 0
      let penY = 0
      const baseline = lineIndex * (font.ascent - font.descent + font.lineGap)
      run.glyphs.forEach((glyph, index) => {
        if (glyph.id === 0) {
          throw new DesignInputError('missing_glyph')
        }
        const position = run.positions[index]
        const x = penX + position.xOffset
        const y = baseline - penY - position.yOffset
        const outline = glyph.path.toSVG()
        if (outline) {
          minX = Math.min(minX, x + glyph.bbox.minX)
          maxX = Math.max(maxX, x + glyph.bbox.maxX)
          minY = Math.min(minY, y - glyph.bbox.maxY)
          maxY = Math.max(maxY, y - glyph.bbox.minY)
          positioned.push({ path: outline, commands: glyph.path.commands, x, y })
        }
        penX += position.xAdvance
        penY += position.yAdvance
      })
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
      const glyphTransform: Matrix = [
        scale, 0, 0, -scale,
        (glyph.x - minX) * scale - width / 2,
        (glyph.y - minY) * scale - height / 2,
      ]
      const matrix = multiply(transform, glyphTransform)
      glyphs.push({ path: glyph.path, matrix, color: layer.color, opacity: layer.opacity })
      let cursor = { x: 0, y: 0 }
      let start = cursor
      for (const command of glyph.commands) {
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
