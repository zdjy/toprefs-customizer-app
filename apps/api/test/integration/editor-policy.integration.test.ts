import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { DesignHistory, emptyEditorDocument, inspectImageBytes, layerGeometry, newTextLayer, parseEditingContext, parseEditorDocument, type EditingContext, type ImageLayer } from '@toprefs-customizer/design-core'
import sharp from 'sharp'
import { reserveFreePort, startApi, type RunningApi } from './support/api-process'

let api: RunningApi
let context: EditingContext
let font: Uint8Array
beforeAll(async () => {
  api = await startApi({ API_PORT: String(await reserveFreePort()), ENABLE_TECHNICAL_CHECKS: '0' })
  const response = await fetch(`${api.baseUrl}/api/v1/practice/editing-contexts`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ productId: 'synthetic-plane' }) })
  const result = await response.json() as { data: unknown }
  context = parseEditingContext(result.data)
  font = new Uint8Array(await (await fetch(`${api.baseUrl}/api/v1/editor-font`)).arrayBuffer())
}, 30_000)
afterAll(async () => { await api?.stop() })
const image = (): ImageLayer => ({ kind: 'image', id: 'image', assetId: 'memory-only', xMm: 20, yMm: 20, widthMm: 60, heightMm: 40, rotationDeg: 0, flipX: false, flipY: false, opacity: 1 })

describe('real API context and shared editor policy', () => {
  test('public list/context/font expose only synthetic data, no cloud design or file generation', async () => {
    const response = await fetch(`${api.baseUrl}/api/v1/practice/products`)
    const raw = await response.text()
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(JSON.parse(raw)).toMatchObject({ ok: true, data: { items: [{ id: 'synthetic-plane', synthetic: true }] } })
    expect(raw).not.toMatch(/pngBase64|pdfBase64|owner|token|password|fixtures|[A-Z]:\\|stack/)
    expect(context.product.synthetic).toBe(true)
    expect(context.product.faces).toHaveLength(2)
    for (const endpoint of ['/api/v1/designs', '/api/v1/assets', '/api/technical/text-output']) {
      const denied = await fetch(`${api.baseUrl}${endpoint}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
      expect(denied.status).toBe(404)
      expect(await denied.text()).not.toMatch(/pngBase64|pdfBase64|stack|[A-Z]:\\/)
    }
  })
  test('rejects unknown products and extra self-reported context fields', async () => {
    for (const [body, status] of [[{ productId: 'missing' }, 404], [{ productId: 'synthetic-plane', policy: { maxLayersPerRegion: 999 } }, 400], [null, 400]] as const) {
      const response = await fetch(`${api.baseUrl}/api/v1/practice/editing-contexts`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      expect(response.status).toBe(status)
      expect(await response.json()).toMatchObject({ ok: false })
    }
  })
  test('弧形文字以完整轮廓校验凹口和贴边，旋转与翻转后重新校验', () => {
    const document = emptyEditorDocument(context)
    const text = newTextLayer('curve')
    if (text.kind !== 'text') throw Error('缺少文字')
    const layer = { ...text, text: '裁判 08', curveDeg: 100, xMm: 0, yMm: 40 }
    document.regions[2].layers.push(layer)
    expect(parseEditorDocument(document, context, font).regions[2].layers[0]).toEqual(layer)
    layer.xMm = -0.2
    expect(() => parseEditorDocument(document, context, font)).toThrow(/完整图文超出区域/)
    Object.assign(layer, { xMm: 10, rotationDeg: 25, flipY: true })
    expect(parseEditorDocument(document, context, font).regions[2].layers[0]).toEqual(layer)
    layer.xMm = 39
    expect(() => parseEditorDocument(document, context, font)).toThrow(/完整图文超出区域/)
  })

  test('组合排版按实际字形裁定区域，图片拒绝文字属性', () => {
    const document = emptyEditorDocument(context)
    const layer = { ...newTextLayer('type'), text: 'AB\n中中', xMm: 8, yMm: 8, curveDeg: -60,
      slantDeg: -20, paragraphSpacingPct: 10, letterSpacingPct: 20 }
    document.regions[0].layers.push(layer)
    expect(parseEditorDocument(document, context, font).regions[0].layers[0]).toEqual(layer)
    layer.xMm = -1
    expect(() => parseEditorDocument(document, context, font)).toThrow(/完整图文超出区域/)
    document.regions[0].layers[0] = Object.assign(image(), { slantDeg: 10 })
    expect(() => parseEditorDocument(document, context, font)).toThrow()
  })

  test('whole image cannot bridge concave notch even when all four corners are inside', () => {
    const document = emptyEditorDocument(context)
    document.regions[2].layers.push(image())
    expect(() => parseEditorDocument(document, context, font)).toThrow(/完整图文超出区域/)
    document.regions[2].layers[0] = { ...image(), xMm: 5, yMm: 40, widthMm: 25, heightMm: 25, rotationDeg: 15, flipX: true, flipY: true }
    expect(parseEditorDocument(document, context, font).regions[2].layers).toHaveLength(1)
  })
  test('uses actual visible glyph curves rather than rejecting whitespace over a concave gap', () => {
    const document = emptyEditorDocument(context)
    const layer = newTextLayer('visible-text')
    if (layer.kind !== 'text') throw new Error('Expected text')
    layer.text = '中          中'
    const measured = layerGeometry(layer, font)
    layer.fontSizeMm *= 60 / measured.widthMm
    layer.xMm = 20
    layer.yMm = 50
    document.regions[2].layers.push(layer)
    expect(parseEditorDocument(document, context, font).regions[2].layers[0]).toMatchObject({ text: layer.text })
    // Move a visible glyph into the notch, not merely the whitespace.
    layer.xMm = 43
    expect(() => parseEditorDocument(document, context, font)).toThrow(/完整图文超出区域/)
  })
  test('rotation, flips, character/layer limits and context version are checked without truncation', () => {
    const document = emptyEditorDocument(context)
    document.regions[0].layers.push(newTextLayer('text'))
    const first = document.regions[0].layers[0]
    if (first.kind !== 'text') throw new Error('Expected text')
    Object.assign(first, { xMm: 20, yMm: 20, rotationDeg: 25, flipX: true, flipY: true, opacity: 0.3 })
    expect(parseEditorDocument(document, context, font).regions[0].layers[0]).toMatchObject({ rotationDeg: 25, flipX: true, flipY: true })
    first.text = '中'.repeat(101)
    expect(() => parseEditorDocument(document, context, font)).toThrow(/最多100个字符/)
    expect(first.text).toHaveLength(101)
    first.text = '中\r\n08'
    expect(parseEditorDocument(document, context, font).regions[0].layers[0]).toMatchObject({ text: '中\n08' })
    first.text = '😀'
    expect(() => parseEditorDocument(document, context, font)).toThrow(/不支持/)
    first.text = '中'
    document.regions[0].layers = Array.from({ length: 21 }, (_, index) => ({ ...first, id: `text-${index}` }))
    expect(() => parseEditorDocument(document, context, font)).toThrow(/最多20个图层/)
    expect(() => parseEditorDocument({ ...emptyEditorDocument(context), schemaVersion: 1 }, context, font)).toThrow(/版本/)
    expect(() => parseEditorDocument({ ...emptyEditorDocument(context), ownerId: 'forged' }, context, font)).toThrow(/字段/)
  })
  test('50 document steps, undo/redo branching and memory asset references survive only their history', () => {
    const document = emptyEditorDocument(context)
    document.regions[0].layers.push(image())
    const history = new DesignHistory(document)
    const target = { regionId: document.regions[0].regionId, layerId: document.regions[0].layers[0].id }
    for (let index = 1; index <= 55; index += 1) {
      const next = structuredClone(history.current)
      next.regions[0].layers[0].xMm = index
      history.commit(next, { kind: 'edit', ...target })
    }
    expect(history.steps).toHaveLength(50)
    expect(history.steps[0].before.regions[0].layers[0].xMm).toBe(5)
    expect(history.undoCount).toBe(50)
    for (let index = 0; index < 55; index += 1) history.undo()
    expect(history.current.regions[0].layers[0].xMm).toBe(5)
    expect(history.redoCount).toBe(50)
    history.commit(structuredClone(history.current), { kind: 'color' })
    expect(history.redoCount).toBe(50)
    history.redo()
    expect(history.current.regions[0].layers[0].xMm).toBe(6)
    const next = structuredClone(history.current)
    next.regions[0].layers = []
    history.commit(next, { kind: 'remove', ...target })
    expect(history.redoCount).toBe(0)
    expect(history.assetIds().has('memory-only')).toBe(true)
    for (let index = 0; index < 51; index += 1) { const empty = structuredClone(history.current); empty.color = index % 2 ? '#ffffff' : '#171717'; history.commit(empty, { kind: 'color' }) }
    expect(history.assetIds().size).toBe(0)
    expect(new DesignHistory(emptyEditorDocument(context)).undoCount).toBe(0)
  })
  test('actual static PNG/JPEG/WebP bytes pass, oversized, forged and animated inputs reject', async () => {
    for (const format of ['png', 'jpeg', 'webp'] as const) {
      const bytes = await sharp({ create: { width: 32, height: 16, channels: 3, background: 'red' } }).toFormat(format).toBuffer()
      expect(inspectImageBytes(bytes)).toMatchObject({ width: 32, height: 16, mime: `image/${format}` })
    }
    const oversized = await sharp({ create: { width: 4097, height: 1, channels: 3, background: 'red' } }).png().toBuffer()
    expect(() => inspectImageBytes(oversized)).toThrow(/4096/)
    expect(() => inspectImageBytes(new Uint8Array(10_000_001))).toThrow(/10,000,000/)
    expect(() => inspectImageBytes(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toThrow(/真实PNG/)
    const png = await sharp({ create: { width: 2, height: 2, channels: 3, background: 'red' } }).png().toBuffer()
    const animation = Buffer.alloc(20)
    animation.writeUInt32BE(8, 0)
    animation.write('acTL', 4)
    expect(() => inspectImageBytes(Buffer.concat([png.subarray(0, 33), animation, png.subarray(33)]))).toThrow(/动画/)
    const webp = await sharp({ create: { width: 2, height: 2, channels: 4, background: 'red' } }).webp().toBuffer()
    const animChunk = Buffer.alloc(14)
    animChunk.write('ANIM')
    animChunk.writeUInt32LE(6, 4)
    const animatedWebp = Buffer.concat([webp, animChunk])
    animatedWebp.writeUInt32LE(animatedWebp.length - 8, 4)
    expect(() => inspectImageBytes(animatedWebp)).toThrow(/动画/)
  })
})
