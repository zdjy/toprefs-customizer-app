import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import sharp from 'sharp'
import { sampleDocument } from '@toprefs-customizer/design-core'
import { reserveFreePort, startApi, type RunningApi } from './support/api-process'

let api: RunningApi
let disabled: RunningApi
beforeAll(async () => {
  api = await startApi({ API_PORT: String(await reserveFreePort()), ENABLE_TECHNICAL_CHECKS: '1' })
  disabled = await startApi({ API_PORT: String(await reserveFreePort()), ENABLE_TECHNICAL_CHECKS: '0' })
}, 30_000)
afterAll(async () => {
  await api?.stop()
  await disabled?.stop()
})
async function output(document: unknown, target = api) {
  return fetch(`${target.baseUrl}/api/technical/text-output`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(document) })
}
interface GeneratedOutput {
  ok: boolean
  data: {
    document: { layers: { text: string }[] }
    layout: { widthPx: number; heightPx: number; glyphs: unknown[] }
    pngBase64: string
    pdfBase64: string
  }
}

describe('隔离文字文件生成', () => {
  it('真实 worker 生成毫米 PNG、透明 sRGB 像素及只有轮廓的 PDF', async () => {
    const response = await output(sampleDocument())
    const raw = await response.text()
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(raw).not.toMatch(/toprefs-text-|fixtures\/fonts|[A-Z]:\\|127\.0\.0\.1|stack/)
    const result = JSON.parse(raw) as GeneratedOutput
    expect(result.ok).toBe(true)
    expect(result.data.document.layers[0].text).toBe('鼎裁 Ab12\n号码 08')
    expect(result.data.layout).toMatchObject({ widthPx: 945, heightPx: 591 })
    const png = Buffer.from(result.data.pngBase64, 'base64')
    const metadata = await sharp(png).metadata()
    expect(metadata).toMatchObject({ width: 945, height: 591, density: 300, space: 'srgb', hasAlpha: true, hasProfile: true })
    const { data, info } = await sharp(png).raw().toBuffer({ resolveWithObject: true })
    const alpha: number[] = []
    for (let offset = 3; offset < data.length; offset += info.channels) alpha.push(data[offset])
    expect(Math.max(...new Set(alpha))).toBeGreaterThan(0)
    expect(Math.max(...new Set(alpha))).toBeLessThanOrEqual(205)
    expect(alpha[0]).toBe(0)
    const pdf = Buffer.from(result.data.pdfBase64, 'base64').toString('latin1')
    expect(pdf).toMatch(/^%PDF-/)
    const mediaBox = pdf.match(/\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/)
    expect(Number(mediaBox?.[1])).toBeCloseTo(80 / 25.4 * 72, 4)
    expect(Number(mediaBox?.[2])).toBeCloseTo(50 / 25.4 * 72, 4)
    expect(pdf).toMatch(/\n[\d. -]+ c\n/)
    expect(pdf).not.toMatch(/\nBT\b|\/Subtype \/Image|\/Type \/Font/)
    expect(pdf).toContain('/DeviceRGB')
    expect(pdf).toContain('/DefaultRGB [/ICCBased')
  }, 30_000)

  it('未显式启用时字体及生成入口均不可访问', async () => {
    expect((await output(sampleDocument(), disabled)).status).toBe(404)
    expect((await fetch(`${disabled.baseUrl}/api/technical/text-output/font`)).status).toBe(404)
  })

  it.each([
    ['不支持文档版本', { ...sampleDocument(), schemaVersion: 2 }, 'invalid_document'],
    ['拒绝额外路径字段', { ...sampleDocument(), fontPath: '../../private' }, 'invalid_document'],
    ['超量字符', sampleDocument('中'.repeat(101)), 'invalid_document'],
    ['缺字', sampleDocument('\u{20000}'), 'missing_glyph'],
    ['不支持字形', sampleDocument('😀'), 'unsupported_text'],
  ])('%s 明确失败且无文件或内部路径', async (_name, document, reason) => {
    const response = await output(document)
    const raw = await response.text()
    expect(response.status).toBe(reason === 'invalid_document' ? 400 : 422)
    expect(JSON.parse(raw)).toMatchObject({ ok: false, error: { code: 'invalid_request', details: { reason } } })
    expect(raw).not.toMatch(/pngBase64|pdfBase64|toprefs-text-|[A-Z]:\\|stack/)
  }, 30_000)

  it('旋转、双翻转与透明度沿用同一轮廓，越界明确失败', async () => {
    const document = sampleDocument()
    Object.assign(document.layers[0], { rotationDeg: 30, flipX: true, flipY: true, opacity: 0.4 })
    expect((await output(document)).status).toBe(200)
    document.layers[0].xMm = 79
    const response = await output(document)
    expect(response.status).toBe(422)
    expect(await response.json()).toMatchObject({ error: { details: { reason: 'outside_region' } } })
  }, 30_000)
})
