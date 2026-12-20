import { lstat, mkdir, readFile, readdir, rmdir, unlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import sharp from 'sharp'
import { emptyEditorDocument, parseEditingContext, parseEditorDocument, SAMPLE_FONT } from '@toprefs-customizer/design-core'
import type { DraftDetail, PublicationCheck } from '@toprefs-customizer/contracts'
import { printRisks } from '../effects/checks'
import { generator, verifyPackage } from '../effects/verify-package'
import { renderWorker } from '../effects/render-worker'
import { digest, DraftError } from './draft-input'
import type { DraftMedia } from './draft-media'

export function candidate(detail: DraftDetail, check: PublicationCheck) {
  return parseEditingContext({ product: { id: check.checkId, productId: check.productId, name: detail.draft.name,
    synthetic: true, faces: detail.draft.faces, palette: detail.draft.palette }, policy: detail.policy })
}

// Sample inputs are reproducible for this generator and independent of customer uploads.
const sampleId = 'sample-badge'
const edge = 96
export const sampleGenerator = [generator, SAMPLE_FONT.sha256, 'practice-badge-1'].join(':')

async function sampleInput(detail: DraftDetail, check: PublicationCheck) {
  const context = candidate(detail, check)
  const font = await readFile('fixtures/fonts/NotoSansSC.ttf')
  const document = emptyEditorDocument(context)
  const badge = await sharp(Buffer.from('<svg width="96" height="96" xmlns="http://www.w3.org/2000/svg"><circle cx="48" cy="48" r="46" fill="#c7000b"/><path d="M21 48L40 67L75 30" fill="none" stroke="white" stroke-width="10"/></svg>')).png().toBuffer()
  const regions = context.product.faces.flatMap((face, faceIndex) => face.regions.map((region, regionIndex) => ({
    face, region, field: 'faces.' + faceIndex + '.regions.' + regionIndex,
  })))
  for (const [index, row] of document.regions.entries()) {
    const { region } = regions[index]
    const size = Math.min(region.widthMm, region.heightMm)
    const unit = Math.min(size / 10, 6)
    row.layers.push({ kind: 'text', id: 'label-' + index, text: '鼎', fontId: SAMPLE_FONT.id,
      fontSizeMm: unit, xMm: unit, yMm: unit, rotationDeg: 0, flipX: false, flipY: false, opacity: 1, color: '#164e63' })
    row.layers.push({ kind: 'image', id: 'badge-' + index, assetId: sampleId, xMm: unit, yMm: unit * 3,
      widthMm: unit * 2, heightMm: unit * 2, rotationDeg: 0, flipX: false, flipY: false, opacity: 1 })
  }
  try {
    parseEditorDocument(document, context, font)
  } catch {
    for (const [index, row] of document.regions.entries()) {
      const isolated = emptyEditorDocument(context)
      isolated.regions[index].layers = row.layers
      try { parseEditorDocument(isolated, context, font) } catch {
        const { face, region, field } = regions[index]
        throw new DraftError(field, face.name + ' · ' + region.name + ' 无法放入图文样例，请核对轮廓、尺寸和两层编辑上限')
      }
    }
    throw new DraftError('faces', '请核对全部区域的图文样例与编辑上限')
  }
  const risks = printRisks(context, document, new Map([[sampleId, { width: edge, height: edge }]]))
  return { context, document, badge, risks }
}

async function background(detail: DraftDetail, index: number, media: DraftMedia) {
  const { assets, faces } = detail.draft
  const face = faces[index]
  const base = assets.find(asset => asset.purpose === 'template' && asset.target === face.id)
  // A square plate matches the 220 mm centered placement in the editor and effect worker.
  const side = 2048
  const canvas = base ? sharp(await media.read(base.id, base.digest)).rotate().resize(side, side)
    : sharp({ create: { width: side, height: side, channels: 4, background: 'transparent' } })
  const overlays = []
  for (const region of face.regions) {
    const asset = assets.find(item => item.purpose === 'region' && item.target === region.id)
    if (!asset) continue
    const width = Math.max(1, Math.round(region.widthMm * side / 220))
    const height = Math.max(1, Math.round(region.heightMm * side / 220))
    const points = region.polygon.map(p => [p.x, p.y].join(',')).join(' ')
    const mask = '<svg xmlns="http://www.w3.org/2000/svg" width="' + width + '" height="' + height + '" viewBox="0 0 ' + region.widthMm + ' ' + region.heightMm + '"><polygon points="' + points + '"/></svg>'
    const input = await sharp(await media.read(asset.id, asset.digest)).rotate().resize(width, height).ensureAlpha()
      .composite([{ input: Buffer.from(mask), blend: 'dest-in' }]).png().toBuffer()
    overlays.push({ input, gravity: 'centre' })
  }
  return canvas.composite(overlays).png().toBuffer()
}

const outputFile = /^(?:face-[0-7][.]png|overview[.]png|production[.]zip)$/
const inputFile = /^(?:product(?:-[1-7])?|input[.]json|asset-sample-badge)$/

async function removeWorker(stage: string) {
  if (!(await lstat(stage)).isDirectory()) throw Error('invalid_stage')
  const files = await readdir(stage, { withFileTypes: true })
  if (files.some(file => !file.isFile() || !(inputFile.test(file.name) || outputFile.test(file.name)))) {
    throw Error('unrecognized_stage_file')
  }
  for (const file of files) await unlink(path.join(stage, file.name))
  await rmdir(stage)
}

// Keep the ownership marker until all recognized files have been removed.
export async function removeSample(directory: string, id: string) {
  const info = await lstat(directory).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error
    return null
  })
  if (!info) return
  if (!info.isDirectory()) throw Error('invalid_sample_directory')
  const files = await readdir(directory, { withFileTypes: true })
  const marker = '.publication-' + id
  if (!files.some(file => file.isFile() && file.name === marker)) throw Error('unknown_sample_owner')
  for (const file of files) {
    if (file.name === 'worker' && file.isDirectory()) continue
    if (!file.isFile() || !(file.name === marker || outputFile.test(file.name) || /^[a-f0-9]{64}[.]png$/.test(file.name))) {
      throw Error('unrecognized_sample_file')
    }
  }
  if (files.some(file => file.name === 'worker')) await removeWorker(path.join(directory, 'worker'))
  for (const file of files) if (file.isFile() && file.name !== marker) await unlink(path.join(directory, file.name))
  await unlink(path.join(directory, marker))
  await rmdir(directory)
}

export async function renderSample(directory: string, detail: DraftDetail, check: PublicationCheck, media: DraftMedia) {
  const { context, document, badge, risks } = await sampleInput(detail, check)
  await mkdir(path.dirname(directory), { recursive: true, mode: 0o700 })
  await mkdir(directory, { mode: 0o700 })
  await writeFile(path.join(directory, '.publication-' + check.checkId), '', { flag: 'wx', mode: 0o600 })
  const stage = path.join(directory, 'worker')
  await mkdir(stage, { mode: 0o700 })
  try {
    const photos: string[] = []
    for (const index of context.product.faces.keys()) {
      const bytes = await background(detail, index, media)
      const name = digest(bytes) + '.png'
      if (!photos.includes(name)) await writeFile(path.join(directory, name), bytes, { flag: 'wx', mode: 0o600 })
      photos.push(name)
      await writeFile(path.join(stage, index ? 'product-' + index : 'product'), bytes, { mode: 0o600 })
    }
    await writeFile(path.join(stage, 'asset-' + sampleId), badge, { mode: 0o600 })
    await writeFile(path.join(stage, 'input.json'), JSON.stringify({ context, document, facePhotos: true,
      production: { revision: detail.revision, generator } }), { mode: 0o600 })
    await renderWorker(stage)
    const files: PublicationCheck['files'] = []
    const names = [...context.product.faces.map(face => face.name), '多面总览']
    for (const [index, name] of names.entries()) {
      const key = index === names.length - 1 ? 'overview' : 'face-' + index
      const bytes = await readFile(path.join(stage, key + '.png'))
      await writeFile(path.join(directory, key + '.png'), bytes, { flag: 'wx', mode: 0o600 })
      files.push({ key, name: name + '.png', digest: digest(bytes) })
    }
    const archive = await readFile(path.join(stage, 'production.zip'))
    await verifyPackage(archive, context, document, detail.revision, files,
      [{ local: sampleId, digest: digest(badge), mime: 'image/png' }])
    await writeFile(path.join(directory, 'production.zip'), archive, { flag: 'wx', mode: 0o600 })
    files.push({ key: 'production', name: '完整制版.zip', digest: digest(archive) })
    return { files, risks, photos }
  } finally {
    await removeWorker(stage)
  }
}
