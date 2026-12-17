import type { EditingContextResult, ProductListResult } from '@toprefs-customizer/contracts'
import { objectValue, onlyFields, parseEditingContext as parseContext } from '@toprefs-customizer/design-core'
import { ApiRequestError } from '../client'

function readProducts(input: unknown): ProductListResult {
  const result = objectValue(input)
  onlyFields(result, ['items'])
  if (!Array.isArray(result.items) || result.items.length > 20) throw new ApiRequestError('internal_error', '商品列表格式不合法，请手动重试', null, null)
  return { items: result.items.map((inputItem: unknown) => {
    const item = objectValue(inputItem)
    onlyFields(item, ['id', 'name', 'synthetic'])
    if (typeof item.id !== 'string' || !/^[a-z0-9_-]{1,40}$/.test(item.id) || typeof item.name !== 'string' || !item.name || item.name.length > 100 || item.synthetic !== true) throw new ApiRequestError('internal_error', '商品列表格式不合法，请手动重试', null, null)
    return { id: item.id, name: item.name, synthetic: true }
  }) }
}
export function parseProducts(input: unknown): ProductListResult {
  try { return readProducts(input) }
  catch { throw new ApiRequestError('internal_error', '商品列表格式不合法，请手动重试', null, null) }
}
export function parseEditingContext(input: unknown): EditingContextResult {
  try { return parseContext(input) }
  catch { throw new ApiRequestError('internal_error', '编辑上下文格式不合法，请重新打开合成模板', null, null) }
}
