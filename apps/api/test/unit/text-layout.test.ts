import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { countCharacters, layoutDocument, layoutTextLayer, parseDesignDocument, parseTextLayer, sampleDocument } from '@toprefs-customizer/design-core'

const bytes = readFileSync(path.resolve(process.cwd(), 'fixtures/fonts/NotoSansSC.ttf'))

describe('毫米文字文档与共享轮廓', () => {
  it('按排版位置沿圆弧转动字形，反向弯曲时两端高低互换', () => {
    const layer = sampleDocument('中中中中中').layers[0]
    const straight = layoutTextLayer(layer, bytes)
    for (const curveDeg of [90, -90, 180, -180]) {
      const curved = layoutTextLayer(parseTextLayer({ ...layer, curveDeg }, 2), bytes)
      const [left, , center, , right] = curved.glyphs.map(glyph => glyph.matrix)
      expect(Math.sign(left[1])).toBe(-Math.sign(curveDeg))
      expect(Math.sign(right[1])).toBe(Math.sign(curveDeg))
      expect(center[1]).toBeCloseTo(0)
      expect(Math.sign(left[5] - center[5])).toBe(Math.sign(curveDeg))
      expect(curved.heightMm).toBeGreaterThan(straight.heightMm)
      expect(curved.glyphs.map(g => g.path)).toEqual(straight.glyphs.map(g => g.path))
      expect(Math.hypot(left[0], left[1])).toBeCloseTo(straight.glyphs[0].matrix[0], 8)
    }
  })

  it('模式 2 接收多行整数角度，拉直后兼容旧稿和换行', () => {
    const layer = sampleDocument('字').layers[0]
    expect(parseTextLayer({ ...layer, curveDeg: 0 }, 2)).toEqual(layer)
    expect(layoutTextLayer(parseTextLayer({ ...layer, curveDeg: 80 }, 2), bytes)).toEqual(layoutTextLayer(layer, bytes))
    for (const curveDeg of [-181, 181, 0.5, NaN, '10', null]) {
      expect(() => parseTextLayer({ ...layer, curveDeg }, 2)).toThrow()
    }
    expect(() => parseTextLayer({ ...layer, curveDeg: 70 }, 1)).toThrow()
    expect(parseTextLayer({ ...layer, text: 'A\rB', curveDeg: 10 }, 2)).toMatchObject({ text: 'A\nB', curveDeg: 10 })
    expect(parseTextLayer({ ...layer, text: 'A\rB', curveDeg: 0 }, 2).text).toBe('A\nB')
  })

  it('按字号换算字距与段距，保留空行和末字宽度，倾斜独立于旋转', () => {
    const layer = { ...sampleDocument('中中\n\n中').layers[0], fontSizeMm: 10 }
    const straight = layoutTextLayer(layer, bytes)
    const spaced = layoutTextLayer({ ...layer, letterSpacingPct: 5, paragraphSpacingPct: 20 }, bytes)
    expect(spaced.widthMm - straight.widthMm).toBeCloseTo(0.5, 8)
    expect(spaced.heightMm - straight.heightMm).toBeCloseTo(4, 8)
    for (const slantDeg of [30, -30]) {
      const [a, b, c] = layoutTextLayer({ ...layer, slantDeg }, bytes).glyphs[0].matrix
      expect(b).toBe(0)
      expect(c / a).toBeCloseTo(Math.tan(slantDeg * Math.PI / 180), 8)
    }
  })

  it('逐行弯曲只变换一次，单字保留倾斜，行间保留外伸空间', () => {
    const layer = { ...sampleDocument('中中中').layers[0], letterSpacingPct: -10, slantDeg: 12 }
    for (const curveDeg of [90, -90, 180, -180]) {
      const first = layoutTextLayer({ ...layer, curveDeg }, bytes)
      const multi = layoutTextLayer({ ...layer, curveDeg, text: '中中中\n中中\n中' }, bytes)
      expect(multi.glyphs.slice(0, 3).map(g => g.matrix.slice(0, 4))).toEqual(first.glyphs.map(g => g.matrix.slice(0, 4)))
      expect(Math.sign(multi.glyphs[3].matrix[1])).toBe(-Math.sign(curveDeg))
      expect(multi.glyphs[5].matrix[1]).toBe(0)
      expect(multi.glyphs[5].matrix[2]).toBeGreaterThan(0)
      expect(multi.heightMm).toBeGreaterThan(first.heightMm + layoutTextLayer({ ...layer, text: '中中', curveDeg }, bytes).heightMm)
    }
  })

  it('已有单行弯曲稿的前导空格和组合附标保持原可见框', () => {
    const layer = { ...sampleDocument(' x\u0301').layers[0], curveDeg: 120 }
    const outline = layoutTextLayer(layer, bytes)
    expect(outline.widthMm).toBeCloseTo(6.846798237, 8)
    expect(outline.heightMm).toBeCloseTo(3.957077224, 8)
    expect(outline.glyphs[0].matrix.slice(0, 4)).toEqual(outline.glyphs[1].matrix.slice(0, 4))
  })

  it('接近零度时长短行与单字行沿用水平排版的左起点与基线', () => {
    const layer = sampleDocument('中中中中中\n中中\n中').layers[0]
    const straight = layoutTextLayer(layer, bytes)
    const curved = layoutTextLayer({ ...layer, curveDeg: 1 }, bytes)
    for (const index of [0, 5, 7]) {
      const origin = straight.glyphs[index].matrix
      const bent = curved.glyphs[index].matrix
      expect(Math.abs(origin[4] - bent[4])).toBeLessThan(0.1)
      expect(Math.abs(origin[5] - bent[5])).toBeLessThan(0.2)
    }
  })

  it('新属性只用于模式 2，规范化省略零值并拒绝错误类型和越界', () => {
    const layer = sampleDocument('中').layers[0]
    for (const [key, min, max] of [['letterSpacingPct', -10, 100], ['paragraphSpacingPct', -20, 200], ['slantDeg', -30, 30]] as const) {
      expect(parseTextLayer({ ...layer, [key]: 0 }, 2)).toEqual(layer)
      expect(() => parseTextLayer({ ...layer, [key]: 0 }, 1)).toThrow()
      for (const value of [min, max]) expect(parseTextLayer({ ...layer, [key]: value }, 2)[key]).toBe(value)
      for (const value of [min - 1, max + 1, 1.5, '2', null]) {
        expect(() => parseTextLayer({ ...layer, [key]: value }, 2)).toThrow()
      }
    }
  })

  it('统一 CRLF 和 Unicode 码点，保留可编辑文字并产生中文数字轮廓', () => {
    expect(countCharacters('中\r\n😀')).toBe(3)
    const document = parseDesignDocument(sampleDocument('鼎裁 Ab12\r\n号码 08'))
    const result = layoutDocument(document, bytes)
    expect(document.layers[0].text).toBe('鼎裁 Ab12\n号码 08')
    expect(result.characterCount).toBe(13)
    expect(result.glyphs.filter(glyph => glyph.path.length > 0).length).toBeGreaterThan(6)
    expect(result.widthPx).toBe(945)
    expect(result.heightPx).toBe(591)
    expect(result.glyphs.every(glyph => glyph.matrix.every(Number.isFinite))).toBe(true)
  })

  it('旋转与双翻转改变真实毫米矩阵，不改变字符或轮廓内容', () => {
    const document = parseDesignDocument(sampleDocument('Ab12'))
    const original = layoutDocument(document, bytes)
    Object.assign(document.layers[0], { rotationDeg: 30, flipX: true, flipY: true })
    const transformed = layoutDocument(document, bytes)
    expect(transformed.glyphs.map(glyph => glyph.path)).toEqual(original.glyphs.map(glyph => glyph.path))
    const matrix = transformed.glyphs[0].matrix
    expect(matrix[0]).toBeCloseTo(-Math.cos(Math.PI / 6) * 0.006, 8)
    expect(matrix[1]).toBeCloseTo(-0.003, 8)
    expect(matrix[2]).toBeCloseTo(-0.003, 8)
    expect(matrix[3]).toBeCloseTo(Math.cos(Math.PI / 6) * 0.006, 8)
  })
})
