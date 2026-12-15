import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import PDFDocument from 'pdfkit'
import sharp from 'sharp'
import { DesignInputError, GENERATOR_VERSION, SAMPLE_FONT, layoutDocument, outlineSvg, parseDesignDocument } from '@toprefs-customizer/design-core'

async function generate(directory: string): Promise<void> {
  const document = parseDesignDocument(JSON.parse(await readFile(path.join(directory, 'document.json'), 'utf8')) as unknown)
  const bytes = await readFile(path.resolve('fixtures/fonts/NotoSansSC.ttf'))
  if (createHash('sha256').update(bytes).digest('hex') !== SAMPLE_FONT.sha256) throw new Error('font_integrity')
  const layout = layoutDocument(document, bytes)
  const png = await sharp(Buffer.from(outlineSvg(document, layout))).withIccProfile('srgb').withMetadata({ density: 300 }).png().toBuffer()
  const pointsPerMm = 72 / 25.4
  const pdf = new PDFDocument({ size: [document.widthMm * pointsPerMm, document.heightMm * pointsPerMm], margin: 0, compress: false, autoFirstPage: true })
  // DefaultRGB 以 ICC 定义所有 RGB 路径，避免依赖接收软件的设备 RGB 默认值。
  const profile = await readFile(path.join(path.dirname(require.resolve('pdfkit')), 'data/sRGB_IEC61966_2_1.icc'))
  const profileReference = pdf.ref({ N: 3, Alternate: 'DeviceRGB' })
  profileReference.end(profile)
  pdf.page.colorSpaces.DefaultRGB = ['ICCBased', profileReference]
  const chunks: Buffer[] = []
  const finished = new Promise<Buffer>((resolve, reject) => {
    pdf.on('data', (chunk: Buffer) => chunks.push(chunk))
    pdf.on('error', reject)
    pdf.on('end', () => resolve(Buffer.concat(chunks)))
  })
  for (const glyph of layout.glyphs) {
    const matrix = glyph.matrix.map(value => value * pointsPerMm) as [number, number, number, number, number, number]
    pdf.save().transform(...matrix).fillColor(glyph.color).fillOpacity(glyph.opacity).path(glyph.path).fill().restore()
  }
  pdf.end()
  const pdfBytes = await finished
  // 文件只写隔离临时目录；API 在全部文件完成前不返回任何产物。
  await writeFile(path.join(directory, 'region.png'), png)
  await writeFile(path.join(directory, 'region.pdf'), pdfBytes)
  await writeFile(path.join(directory, 'result.json'), JSON.stringify({ document, layout, generatorVersion: GENERATOR_VERSION }))
}
const directory = process.argv[2]
if (!directory) process.exit(2)
generate(directory).catch((error: unknown) => {
  process.stderr.write(error instanceof DesignInputError ? error.code : 'generation_failed')
  process.exitCode = 1
})
