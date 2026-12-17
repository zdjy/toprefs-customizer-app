import { SAMPLE_FONT, type EditingContext } from '@toprefs-customizer/design-core'
import type { ProductListResult } from '@toprefs-customizer/contracts'
import { ApiRequestError, request, requestBinary } from '../client'
import { parseEditingContext, parseProducts } from './parse'

export async function fetchProducts(): Promise<ProductListResult> {
  return parseProducts(await request<unknown>('/v1/practice/products'))
}
export async function fetchEditingContext(productId: string): Promise<EditingContext> {
  return parseEditingContext(await request<unknown>('/v1/practice/editing-contexts', { method: 'POST', body: { productId } }))
}
export async function fetchEditorFont(): Promise<Uint8Array> {
  const bytes = await requestBinary('/v1/editor-font')
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  const hash = Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, '0')).join('')
  if (hash !== SAMPLE_FONT.sha256) throw new ApiRequestError('internal_error', '样例字体校验失败，请重新打开合成模板', null, null)
  return new Uint8Array(bytes)
}
