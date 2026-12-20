import { createHash } from 'node:crypto'
import { crc32, inflateSync } from 'node:zlib'
import sharp from 'sharp'
import { PDFDocument, PDFName, PDFRawStream } from 'pdf-lib'
import { objectValue, SAMPLE_FONT, type EditingContext, type EditorDocument } from '@toprefs-customizer/design-core'

export const generator = 'plane-1'

function verifyPngChunks(bytes: Buffer) {
  let offset = 8
  while (offset + 12 <= bytes.length) {
    const length = bytes.readUInt32BE(offset)
    const end = offset + 8 + length
    if (end + 4 > bytes.length || crc32(bytes.subarray(offset + 4, end)) !== bytes.readUInt32BE(end)) throw Error('png_crc')
    const type = bytes.toString('latin1', offset + 4, offset + 8)
    offset = end + 4
    if (type === 'IEND') {
      if (length !== 0 || offset !== bytes.length) throw Error('png_trailer')
      return
    }
  }
  throw Error('png_incomplete')
}

function verifyPdfKitIndex(bytes: Buffer, offset: number, pdf: PDFDocument) {
  const index = bytes.toString('latin1', offset).split('\n')
  const objects = pdf.context.enumerateIndirectObjects()
  if (index[0] !== 'xref' || index[1] !== '0 ' + (objects.length + 1) || index[objects.length + 3] !== 'trailer') throw Error('pdf_xref')
  for (const [ref] of objects) {
    const entry = index[ref.objectNumber + 2]
    if (!entry || !/^\d{10} 00000 n ?$/.test(entry)) throw Error('pdf_xref_entry')
    const start = Number(entry.slice(0, 10))
    const header = ref.objectNumber + ' 0 obj\n'
    if (start >= offset || bytes[start - 1] !== 0x0a || bytes.toString('latin1', start, start + header.length) !== header) {
      throw Error('pdf_xref_offset')
    }
  }
}

async function verifyPdf(bytes: Buffer, region?: { widthMm: number; heightMm: number }) {
  const trailer = /startxref\s+(\d+)\s+%%EOF\s*$/.exec(bytes.subarray(-128).toString('latin1'))
  if (!trailer || !bytes.toString('ascii', 0, 5).startsWith('%PDF-')) throw Error('pdf_structure')
  const offset = Number(trailer[1])
  if (bytes.toString('ascii', offset, offset + 4) !== 'xref') throw Error('pdf_xref')
  const pdf = await PDFDocument.load(bytes, { throwOnInvalidObject: true, updateMetadata: false })
  verifyPdfKitIndex(bytes, offset, pdf)
  for (const [, object] of pdf.context.enumerateIndirectObjects()) {
    if (!(object instanceof PDFRawStream) || object.dict.get(PDFName.of('Subtype')) !== PDFName.of('Image')) continue
    if (object.dict.get(PDFName.of('Filter')) !== PDFName.of('FlateDecode')) throw Error('pdf_image_filter')
    const pixels = inflateSync(object.getContents(), { maxOutputLength: 4096 * 4096 * 4 })
    if (!pixels.length) throw Error('pdf_image_empty')
  }
  const pages = pdf.getPages()
  if (!pages.length || (region && pages.length !== 1)) throw Error('pdf_pages')
  for (const page of pages) {
    const contents = page.node.Contents()
    if (!(contents instanceof PDFRawStream)) throw Error('pdf_content')
    const raw = contents.getContents()
    const stream = contents.dict.has(PDFName.of('Filter')) ? inflateSync(raw) : Buffer.from(raw)
    const commands = stream.toString('latin1').trim().split('\n')
    const box = page.getMediaBox()
    const pointsPerMm = 72 / 25.4
    const width = region ? region.widthMm * pointsPerMm : 595
    const height = region ? region.heightMm * pointsPerMm : 842
    if (box.x !== 0 || box.y !== 0 || Math.abs(box.width - width) > 0.00001 || Math.abs(box.height - height) > 0.00001) throw Error('pdf_size')
    if (commands[0] !== '1 0 0 -1 0 ' + box.height + ' cm') throw Error('pdf_transform')
    if (region) {
      const scale = pointsPerMm.toFixed(6)
      if (commands[1] !== scale + ' 0 0 ' + scale + ' 0 0 cm') throw Error('pdf_scale')
      for (const command of commands) {
        if (!/^(?:(?:-?\d+(?:\.\d+)?|\/[A-Za-z0-9]+) )*(?:cm|q|Q|cs|scn|gs|Do|m|l|c|v|y|h|f|f\*)$/.test(command)) throw Error('pdf_command')
      }
    } else if (!commands.some(command => command.endsWith(' TJ'))) throw Error('pdf_text')
  }
}

export function storedEntries(archive: Buffer): Map<string, Buffer> {
  const entries = new Map<string, Buffer>()
  const end = archive.length - 22
  if (end < 0 || archive.readUInt32LE(end) !== 0x06054b50) throw Error('zip_end')
  const count = archive.readUInt16LE(end + 10)
  const start = archive.readUInt32LE(end + 16)
  let offset = start
  let local = 0
  for (let index = 0; index < count; index++) {
    if (archive.readUInt32LE(offset) !== 0x02014b50 || archive.readUInt32LE(local) !== 0x04034b50 ||
      archive.readUInt32LE(offset + 42) !== local || archive.readUInt16LE(offset + 10) !== 0 || archive.readUInt16LE(local + 8) !== 0) throw Error('zip_header')
    const length = archive.readUInt32LE(offset + 24)
    const nameLength = archive.readUInt16LE(offset + 28)
    const name = archive.toString('utf8', offset + 46, offset + 46 + nameLength)
    const payload = local + 30 + nameLength + archive.readUInt16LE(local + 28)
    if (!length || archive.readUInt32LE(offset + 20) !== length || payload + length > start || entries.has(name) ||
      archive.readUInt16LE(local + 26) !== nameLength || archive.toString('utf8', local + 30, local + 30 + nameLength) !== name) throw Error('zip_entry')
    const bytes = archive.subarray(payload, payload + length)
    if (crc32(bytes) !== archive.readUInt32LE(offset + 16)) throw Error('zip_crc')
    entries.set(name, bytes)
    local = payload + length
    if (archive.readUInt16LE(offset + 8) & 8) {
      if (archive.readUInt32LE(local) !== 0x08074b50) throw Error('zip_descriptor')
      local += 16
    }
    offset += 46 + nameLength + archive.readUInt16LE(offset + 30) + archive.readUInt16LE(offset + 32)
  }
  if (offset !== end || local !== start || offset - start !== archive.readUInt32LE(end + 12)) throw Error('zip_size')
  return entries
}

export async function verifyPackage(archive: Buffer, context: EditingContext, document: EditorDocument, revision: number,
  effects: { key: string; digest: string }[], assets: { local: string; mime: string; digest: string }[]): Promise<void> {
  const entries = storedEntries(archive)
  const manifest = objectValue(JSON.parse(entries.get('manifest.json')?.toString('utf8') ?? 'null'))
  if (manifest.template !== context.product.id || manifest.revision !== revision || manifest.notice !== '练习，禁止投产' ||
    manifest.generator !== generator || manifest.font !== SAMPLE_FONT.sha256 ||
    !Array.isArray(manifest.files) || manifest.files.length !== entries.size - 1) throw Error('zip_manifest')
  const digests = new Map<string, string>()
  const dimensions = new Map<string, { width: unknown; height: unknown }>()
  for (const value of manifest.files) {
    const { name, sha256, bytes, width, height } = objectValue(value)
    if (typeof name !== 'string' || name === 'manifest.json' || digests.has(name)) throw Error('zip_name')
    const data = entries.get(name)
    if (!data || data.length !== bytes || createHash('sha256').update(data).digest('hex') !== sha256 || typeof sha256 !== 'string') throw Error('zip_digest')
    digests.set(name, sha256)
    dimensions.set(name, { width, height })
    if (name === 'specification.pdf' && (width !== undefined || height !== undefined)) throw Error('zip_dimensions')
    if (name.startsWith('effects/') && name.endsWith('.png')) verifyPngChunks(data)
    if (name.startsWith('effects/') || name.startsWith('originals/')) {
      const image = await sharp(data).metadata()
      if (width !== image.autoOrient.width || height !== image.autoOrient.height) throw Error('zip_dimensions')
    }
  }
  const required = new Set(['specification.pdf'])
  const specification = entries.get('specification.pdf')
  if (!specification) throw Error('specification')
  await verifyPdf(specification)
  for (const effect of effects) {
    const name = 'effects/' + effect.key + '.png'
    if (digests.get(name) !== effect.digest) throw Error('zip_effect')
    required.add(name)
  }
  const originals = new Set<string>()
  for (const [faceIndex, face] of context.product.faces.entries()) {
    for (const [index, region] of face.regions.entries()) {
      const key = 'regions/face-' + faceIndex + '-' + index
      required.add(key + '.png')
      required.add(key + '.pdf')
      const png = entries.get(key + '.png')
      const pdf = entries.get(key + '.pdf')
      if (!png || !pdf) throw Error('zip_region')
      verifyPngChunks(png)
      const decoder = sharp(png, { failOn: 'warning' })
      const image = await decoder.metadata()
      if (image.format !== 'png' || !image.hasAlpha || image.density !== 300 || image.width !== Math.ceil(region.widthMm / 25.4 * 300) ||
        image.height !== Math.ceil(region.heightMm / 25.4 * 300)) throw Error('region_pixels')
      const pixels = dimensions.get(key + '.png')
      const millimetres = dimensions.get(key + '.pdf')
      if (pixels?.width !== image.width || pixels.height !== image.height ||
        millimetres?.width !== region.widthMm || millimetres.height !== region.heightMm) throw Error('zip_dimensions')
      await decoder.raw().toBuffer()
      await verifyPdf(pdf, region)
      const section = document.regions.find(row => row.regionId === region.id)
      if (!section) throw Error('region')
      for (const layer of section.layers) {
        if (layer.kind === 'image') originals.add(layer.assetId)
      }
    }
  }
  for (const [index, id] of Array.from(originals).entries()) {
    const asset = assets.find(item => item.local === id)
    if (!asset) throw Error('original')
    const name = 'originals/image-' + index + '.' + asset.mime.split('/')[1]
    if (digests.get(name) !== asset.digest) throw Error('original_digest')
    required.add(name)
  }
  if (required.size !== digests.size || Array.from(required).some(name => !digests.has(name))) throw Error('zip_contents')
}
