import { inspectImageBytes, MAX_IMAGE_BYTES } from '@toprefs-customizer/design-core'
export interface PreviewAsset {
  original: File
  image: ImageBitmap
  width: number
  height: number
}
export async function readPreview(file: File): Promise<PreviewAsset> {
  if (file.size > MAX_IMAGE_BYTES) throw new Error(`图片${file.size}字节，上限10,000,000字节，请自行处理后重传`)
  inspectImageBytes(new Uint8Array(await file.arrayBuffer()))
  let decoded: ImageBitmap
  try {
    decoded = await createImageBitmap(file, { imageOrientation: 'from-image', colorSpaceConversion: 'default' })
  } catch {
    throw new Error('图片无法解码，请重新选择有效的PNG、JPG或WebP静态图片')
  }
  try {
    if (Math.max(decoded.width, decoded.height) > 4096) throw new Error('图片最长边超过4096像素，请自行处理后重传')
    // Only this derived, at most 1024px preview remains decoded in the current page.
    const scale = Math.min(1, 1024 / Math.max(decoded.width, decoded.height))
    const image = await createImageBitmap(decoded, { resizeWidth: Math.max(1, Math.round(decoded.width * scale)), resizeHeight: Math.max(1, Math.round(decoded.height * scale)), resizeQuality: 'high' })
    return { original: file, image, width: decoded.width, height: decoded.height }
  } finally {
    decoded.close()
  }
}
