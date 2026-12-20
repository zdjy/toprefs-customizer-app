import { createHash } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { pipeline } from 'node:stream/promises'
import path from 'node:path'
import { ZipArchive } from 'archiver'
import PDFDocument from 'pdfkit'
import sharp from 'sharp'
import { layerGeometry, objectValue, printResolution, SAMPLE_FONT, type EditingContext, type EditorDocument, type EditorLayer } from '@toprefs-customizer/design-core'

const notice = '练习，禁止投产'
const points = 72 / 25.4
const pixels = 300 / 25.4

async function finish(pdf: PDFDocument): Promise<Buffer> {
  const chunks: Buffer[] = []
  const result = new Promise<Buffer>((resolve, reject) => {
    pdf.on('data', (chunk: Buffer) => chunks.push(chunk))
    pdf.on('error', reject)
    pdf.on('end', () => resolve(Buffer.concat(chunks)))
  })
  pdf.end()
  return result
}

export async function generatePackage(directory: string, context: EditingContext, document: EditorDocument, font: Buffer,
  metadata: unknown, layerSvg: (layer: EditorLayer, font: Buffer, scale: number) => Promise<string>): Promise<void> {
  const { revision, generator } = objectValue(metadata)
  if (typeof revision !== 'number' || typeof generator !== 'string') throw Error('version')
  const archive = new ZipArchive({ store: true })
  const output = pipeline(archive, createWriteStream(path.join(directory, 'production.zip'), { flags: 'wx', mode: 0o600 }))
  const files: { name: string; sha256: string; bytes: number; width?: number; height?: number }[] = []
  const add = (name: string, bytes: Buffer, size?: { width: number; height: number }) => {
    if (!bytes.length || files.some(entry => entry.name === name)) throw Error('entry')
    files.push({ name, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'), ...size })
    archive.append(bytes, { name })
  }
  const product = context.product
  const specification = new PDFDocument({ size: [595, 842], margin: 40, compress: true, autoFirstPage: true })
  specification.font(font).fontSize(15).text(notice).fontSize(11).text(product.name + ' · 第 ' + revision + ' 版')
    .text('模板 ' + product.id).text('单位 mm，区域左上角为原点，向右和向下为正，绕图层中心顺时针旋转。')
    .text('效果图仅作居中预览。图稿使用 sRGB，制作前请人工校色或打样。')
  const profile = await readFile(path.join(path.dirname(require.resolve('pdfkit')), 'data/sRGB_IEC61966_2_1.icc'))
  const originals = new Map<string, string>()
  try {
    for (const [faceIndex, face] of product.faces.entries()) {
      const faceKey = 'face-' + faceIndex
      const effect = await readFile(path.join(directory, faceKey + '.png'))
      const info = await sharp(effect).metadata()
      add('effects/' + faceKey + '.png', effect, { width: info.width, height: info.height })
      for (const [index, region] of face.regions.entries()) {
        const section = document.regions.find(row => row.regionId === region.id)
        if (!section) throw Error('region')
        const key = 'regions/' + faceKey + '-' + index
        const width = Math.ceil(region.widthMm / 25.4 * 300)
        const height = Math.ceil(region.heightMm / 25.4 * 300)
        const pdf = new PDFDocument({ size: [region.widthMm * points, region.heightMm * points], margin: 0, compress: false, autoFirstPage: true })
        const icc = pdf.ref({ N: 3, Alternate: 'DeviceRGB' })
        icc.end(profile)
        pdf.page.colorSpaces.DefaultRGB = ['ICCBased', icc]
        pdf.transform(points, 0, 0, points, 0, 0)
        specification.text(face.name + ' / ' + region.name + '   ' + region.widthMm + ' × ' + region.heightMm + '   ' + key)
        const elements: string[] = []
        for (const [layerIndex, layer] of section.layers.entries()) {
          const { widthMm, heightMm, outline } = layerGeometry(layer, font)
          elements.push(await layerSvg(layer, font, pixels))
          specification.text('图层 ' + (layerIndex + 1) + '  位置 (' + layer.xMm + ', ' + layer.yMm + ')  尺寸 ' + widthMm + ' × ' + heightMm + '  旋转 ' + layer.rotationDeg + '°')
          if (layer.flipX || layer.flipY) {
            specification.text('旋转前翻转：' + [layer.flipX && '水平', layer.flipY && '垂直'].filter(Boolean).join('、'))
          }
          if (layer.kind === 'text') {
            if (!outline) throw Error('outline')
            if (layer.paragraphSpacingPct) specification.text('段落间距：' + layer.paragraphSpacingPct + '%')
            if (layer.letterSpacingPct) specification.text('文字间距：' + layer.letterSpacingPct + '%')
            if (layer.slantDeg) specification.text('字体倾斜：' + layer.slantDeg + '°')
            if (layer.curveDeg) {
              const direction = layer.curveDeg > 0 ? '上拱 +' : '下弯 '
              specification.text('变换前文字弯曲：' + direction + layer.curveDeg + '°')
            }
            for (const glyph of outline.glyphs) {
              pdf.save().transform(...glyph.matrix).fillColor(glyph.color).fillOpacity(glyph.opacity).path(glyph.path).fill().restore()
            }
          } else {
            const bytes = await readFile(path.join(directory, 'asset-' + layer.assetId))
            const image = sharp(bytes)
            const original = await image.metadata()
            if (!['png', 'jpeg', 'webp'].includes(original.format)) throw Error('asset')
            let filename = originals.get(layer.assetId)
            if (!filename) {
              filename = 'originals/image-' + originals.size + '.' + original.format
              originals.set(layer.assetId, filename)
              add(filename, bytes, original.autoOrient)
            }
            const { ppi, level } = printResolution(original.autoOrient, layer)
            const warning = level === 'very-low' ? '严重不足' : level === 'low' ? '清晰度不足' : ''
            specification.text(filename + '   ' + Math.floor(ppi * 10) / 10 + ' PPI  ' + warning)
            const radians = layer.rotationDeg * Math.PI / 180
            const cos = Math.cos(radians)
            const sin = Math.sin(radians)
            const horizontal = layer.flipX ? -1 : 1
            const vertical = layer.flipY ? -1 : 1
            const png = await image.rotate().withIccProfile('srgb').png().toBuffer()
            pdf.save().transform(cos * horizontal, sin * horizontal, -sin * vertical, cos * vertical,
              layer.xMm + widthMm / 2, layer.yMm + heightMm / 2).fillOpacity(layer.opacity)
              .image(png, -widthMm / 2, -heightMm / 2, { width: widthMm, height: heightMm }).restore()
          }
        }
        const svg = '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="' + width + '" height="' + height + '" viewBox="0 0 ' + region.widthMm + ' ' + region.heightMm + '">' + elements.join('') + '</svg>'
        const png = await sharp(Buffer.from(svg)).ensureAlpha().withIccProfile('srgb').withMetadata({ density: 300 }).png().toBuffer()
        add(key + '.png', png, { width, height })
        add(key + '.pdf', await finish(pdf), { width: region.widthMm, height: region.heightMm })
      }
    }
    const overview = await readFile(path.join(directory, 'overview.png'))
    const dimensions = await sharp(overview).metadata()
    add('effects/overview.png', overview, { width: dimensions.width, height: dimensions.height })
    add('specification.pdf', await finish(specification))
    const manifest = { notice, revision, template: product.id, generator, font: SAMPLE_FONT.sha256, files }
    archive.append(Buffer.from(JSON.stringify(manifest, null, 2)), { name: 'manifest.json' })
    await archive.finalize()
    await output
  } catch (error) {
    archive.destroy()
    await Promise.allSettled([output])
    throw error
  }
}
