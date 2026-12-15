import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { countCharacters, layoutDocument, parseDesignDocument, sampleDocument } from '@toprefs-customizer/design-core'

const bytes = readFileSync(path.resolve(process.cwd(), 'fixtures/fonts/NotoSansSC.ttf'))

describe('毫米文字文档与共享轮廓', () => {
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
