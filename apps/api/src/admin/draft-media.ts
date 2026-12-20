import { Injectable, Inject, PayloadTooLargeException } from '@nestjs/common'
import { inspectImageBytes, layoutTextLayer, MAX_IMAGE_BYTES, SAMPLE_FONT, sampleDocument } from '@toprefs-customizer/design-core'
import type { IncomingMessage } from 'node:http'
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import sharp from 'sharp'
import { API_SETTINGS, type ApiSettings } from '../config/settings'
import { identifier } from '../designs/identifier'
import { digest, DraftError } from './draft-input'

@Injectable()
export class DraftMedia {
  constructor(@Inject(API_SETTINGS) private readonly settings: ApiSettings) {}
  private file(id: string) { return path.join(this.settings.catalogDir!, 'draft-assets', identifier(id)) }
  async receive(request: IncomingMessage) {
    const chunks: Buffer[] = []
    let size = 0
    for await (const chunk of request) {
      size += chunk.length
      if (size > MAX_IMAGE_BYTES) throw new PayloadTooLargeException()
      chunks.push(chunk)
    }
    const bytes = Buffer.concat(chunks)
    try {
      const info = inspectImageBytes(bytes)
      const image = sharp(bytes, { failOn: 'warning', limitInputPixels: 4096 * 4096 })
      const meta = await image.metadata()
      if (meta.width !== info.width || meta.height !== info.height || (meta.pages ?? 1) !== 1) throw new Error('image')
      await image.stats()
    } catch { throw new DraftError('assets', '请选择不超过 10 MB、最长边 4096 像素的静态 PNG、JPEG 或 WebP') }
    return bytes
  }
  async store(id: string, bytes: Buffer) {
    const file = this.file(id)
    await mkdir(path.dirname(file), { recursive: true })
    await writeFile(file, bytes, { flag: 'wx' })
  }
  remove(id: string) { return unlink(this.file(id)) }
  async read(id: string, hash: string) {
    const bytes = await readFile(this.file(id)).catch(() => { throw new DraftError('assets', '素材缺失，请恢复原文件后重试，或更换素材并保存') })
    if (digest(bytes) !== hash) throw new DraftError('assets', '素材摘要不符，请恢复原文件后重试，或更换素材并保存')
    return bytes
  }
  async sample() {
    try {
      const font = await readFile('fixtures/fonts/NotoSansSC.ttf')
      if (digest(font) !== SAMPLE_FONT.sha256) throw new Error('font')
      const layer = sampleDocument('鼎裁').layers[0]
      return layoutTextLayer({ ...layer, xMm: 0, yMm: 0 }, font).glyphs
    } catch { throw new DraftError('font', '样例字体不可用，请恢复字体文件后重试') }
  }
}
