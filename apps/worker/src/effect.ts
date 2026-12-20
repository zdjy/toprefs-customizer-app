import { generatePackage } from './production'
import { readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import path from 'node:path'
import sharp from 'sharp'
import { layerGeometry, objectValue, parseEditingContext, parseEditorDocument, SAMPLE_FONT, type EditorLayer } from '@toprefs-customizer/design-core'

const directory = process.argv[2]
const file = (key: string) => path.join(directory, key)

async function layerSvg(layer: EditorLayer, font: Buffer, scale: number) {
  if (layer.kind === 'text') {
    const outline = layerGeometry(layer, font).outline
    if (!outline) throw Error('outline')
    return outline.glyphs.map(glyph => `<path transform="matrix(${glyph.matrix.join(' ')})" fill="${glyph.color}" opacity="${glyph.opacity}" d="${glyph.path}"/>`).join('')
  }
  const { widthMm: width, heightMm: height } = layer
  const transform = `translate(${layer.xMm + width / 2} ${layer.yMm + height / 2}) rotate(${layer.rotationDeg}) scale(${layer.flipX ? -1 : 1} ${layer.flipY ? -1 : 1})`
  const image = await sharp(file('asset-' + layer.assetId)).rotate().resize(Math.ceil(width * scale), Math.ceil(height * scale), { fit: 'fill' }).png().toBuffer()
  return `<image transform="${transform}" x="${-width / 2}" y="${-height / 2}" width="${width}" height="${height}" preserveAspectRatio="none" opacity="${layer.opacity}" xlink:href="data:image/png;base64,${image.toString('base64')}"/>`
}

async function render() {
  const input = objectValue(JSON.parse(await readFile(file('input.json'), 'utf8')))
  const font = await readFile('fixtures/fonts/NotoSansSC.ttf')
  if (createHash('sha256').update(font).digest('hex') !== SAMPLE_FONT.sha256) throw Error('font')
  const context = parseEditingContext(input.context)
  const document = parseEditorDocument(input.document, context, font)
  // A 256 CSS-pixel card at 2x density needs at most 512 pixels, including all faces.
  const faceEdge = input.thumbnail === true ? 512 : 2048
  const overviewEdge = input.thumbnail === true ? 512 : 4096
  const photo = await sharp(file('product')).rotate().resize(faceEdge, faceEdge, { fit: 'inside' }).png().toBuffer({ resolveWithObject: true })
  const { width, height } = photo.info
  // Same 220 mm short edge and centered practice placement as the editor.
  const scale = Math.min(width, height) / 220
  const faces = context.product.faces
  for (const [index, face] of faces.entries()) {
    const groups: string[] = []
    for (const region of face.regions) {
      const row = document.regions.find(r => r.regionId === region.id)
      if (!row) throw Error('region')
      const x = (width - region.widthMm * scale) / 2
      const y = (height - region.heightMm * scale) / 2
      groups.push(`<g transform="translate(${x} ${y}) scale(${scale})">`)
      for (const layer of row.layers) groups.push(await layerSvg(layer, font, scale))
      groups.push('</g>')
    }
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${width}" height="${height}">${groups.join('')}</svg>`
    const background = input.facePhotos === true && index > 0
      ? await sharp(file('product-' + index)).resize(width, height).png().toBuffer()
      : photo.data
    await sharp(background).flatten({ background: document.color }).composite([{ input: Buffer.from(svg) }]).withIccProfile('srgb').png().toFile(file(`face-${index}.png`))
  }
  const columns = Math.ceil(Math.sqrt(faces.length))
  const rows = Math.ceil(faces.length / columns)
  const ratio = overviewEdge / Math.max(columns * width, rows * height)
  const totalWidth = Math.round(columns * width * ratio)
  const totalHeight = Math.round(rows * height * ratio)
  const cells: { input: Buffer; left: number; top: number }[] = []
  for (const index of faces.keys()) {
    const input = await sharp(file(`face-${index}.png`)).resize(Math.floor(totalWidth / columns), Math.floor(totalHeight / rows), { fit: 'inside' }).toBuffer()
    cells.push({ input, left: Math.floor(index % columns * totalWidth / columns), top: Math.floor(Math.floor(index / columns) * totalHeight / rows) })
  }
  await sharp({ create: { width: totalWidth, height: totalHeight, channels: 3, background: '#ffffff' } })
    .composite(cells).withIccProfile('srgb').png().toFile(file('overview.png'))
  if (input.production) await generatePackage(directory, context, document, font, input.production, layerSvg)
}
render().catch(() => { process.stderr.write('effect_failed'); process.exitCode = 1 })
