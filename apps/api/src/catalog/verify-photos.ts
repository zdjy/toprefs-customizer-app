import { ServiceUnavailableException } from '@nestjs/common'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import type { versions } from './tables'

export async function verifyPhotos(version: typeof versions.$inferSelect, catalogDir: string) {
  const names = version.item.faceImages
  if (!names) return
  const directory = path.join(catalogDir, 'publication-checks', version.id)
  for (const name of new Set(names)) {
    if (!/^[a-f0-9]{64}[.]png$/.test(name)) throw new ServiceUnavailableException('product_image_missing')
    const bytes = await readFile(path.join(directory, name)).catch(() => null)
    if (!bytes || createHash('sha256').update(bytes).digest('hex') !== name.slice(0, 64)) throw new ServiceUnavailableException('product_image_missing')
  }
}
