import { EditorPolicyError } from './editor'
export const MAX_IMAGE_BYTES = 10_000_000
export const MAX_IMAGE_EDGE = 4096

export function printResolution(image: { width: number; height: number }, placement: { widthMm: number; heightMm: number }) {
  const horizontal = image.width * 25.4 / placement.widthMm
  const vertical = image.height * 25.4 / placement.heightMm
  const value = Math.min(horizontal, vertical)
  const nearest = Math.round(value)
  const ppi = Math.abs(value - nearest) <= Number.EPSILON * value * 2 ? nearest : value
  const level: 'very-low' | 'low' | null = ppi < 150 ? 'very-low' : ppi < 300 ? 'low' : null
  return { ppi, level }
}
export interface ImageMetadata { mime: 'image/png' | 'image/jpeg' | 'image/webp'; width: number; height: number }

/** Inspect before browser decoding to reject oversized headers and animation without uploading bytes. */
export function inspectImageBytes(bytes: Uint8Array): ImageMetadata {
  if (!bytes.length || bytes.length > MAX_IMAGE_BYTES) throw new EditorPolicyError(`图片${bytes.length}字节，上限10,000,000字节，请自行处理后重传`)
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const ascii = (offset: number, length: number): string => String.fromCharCode(...bytes.slice(offset, offset + length))
  let mime: ImageMetadata['mime']
  let width = 0
  let height = 0
  if (bytes.length >= 24 && bytes[0] === 137 && ascii(1, 3) === 'PNG' && bytes[4] === 13 && bytes[5] === 10 && bytes[6] === 26 && bytes[7] === 10) {
    mime = 'image/png'
    if (ascii(12, 4) !== 'IHDR') throw new EditorPolicyError('PNG文件头损坏，请重新选择图片')
    width = view.getUint32(16)
    height = view.getUint32(20)
    for (let offset = 8; offset + 12 <= bytes.length;) {
      const length = view.getUint32(offset)
      const kind = ascii(offset + 4, 4)
      if (length > bytes.length - offset - 12) throw new EditorPolicyError('PNG文件不完整，请重新选择图片')
      if (kind === 'acTL') throw new EditorPolicyError('不支持动画图片，请改用静态PNG、JPG或WebP')
      offset += length + 12
    }
  } else if (bytes.length >= 4 && bytes[0] === 255 && bytes[1] === 216) {
    mime = 'image/jpeg'
    for (let offset = 2; offset + 4 <= bytes.length;) {
      if (bytes[offset] !== 255) break
      const marker = bytes[offset + 1]
      if (marker === 255) { offset += 1; continue }
      if (marker === 218 || marker === 217) break
      const length = view.getUint16(offset + 2)
      if (length < 2 || offset + 2 + length > bytes.length) throw new EditorPolicyError('JPG文件不完整，请重新选择图片')
      if ([192, 193, 194].includes(marker) && length >= 7) {
        height = view.getUint16(offset + 5)
        width = view.getUint16(offset + 7)
        break
      }
      offset += length + 2
    }
  } else if (bytes.length >= 30 && ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'WEBP') {
    mime = 'image/webp'
    if (view.getUint32(4, true) + 8 !== bytes.length) throw new EditorPolicyError('WebP文件不完整，请重新选择图片')
    const uint24 = (offset: number): number => bytes[offset] + bytes[offset + 1] * 256 + bytes[offset + 2] * 65536
    for (let offset = 12; offset + 8 <= bytes.length;) {
      const kind = ascii(offset, 4)
      const length = view.getUint32(offset + 4, true)
      const start = offset + 8
      if (length > bytes.length - start) throw new EditorPolicyError('WebP文件不完整，请重新选择图片')
      if (kind === 'ANIM' || kind === 'ANMF' || (kind === 'VP8X' && (bytes[start] & 2))) throw new EditorPolicyError('不支持动画图片，请改用静态PNG、JPG或WebP')
      if (kind === 'VP8X' && length >= 10) { width = uint24(start + 4) + 1; height = uint24(start + 7) + 1 }
      if (kind === 'VP8 ' && length >= 10 && !width) { width = view.getUint16(start + 6, true) & 16383; height = view.getUint16(start + 8, true) & 16383 }
      if (kind === 'VP8L' && length >= 5 && !width) {
        const bits = view.getUint32(start + 1, true)
        width = (bits & 16383) + 1
        height = ((bits >>> 14) & 16383) + 1
      }
      offset = start + length + (length % 2)
    }
  } else throw new EditorPolicyError('只接受真实PNG、JPG或WebP静态图片，不接受SVG、PDF或改名文件')
  if (!width || !height) throw new EditorPolicyError('无法读取图片尺寸，请重新选择有效图片')
  if (Math.max(width, height) > MAX_IMAGE_EDGE) throw new EditorPolicyError(`图片${width}×${height}像素，最长边上限4096像素，请自行处理后重传`)
  return { mime, width, height }
}
