import { readFileSync } from 'node:fs'
import path from 'node:path'
import { parseEditingContext, type EditingContext } from '@toprefs-customizer/design-core'

/**
 * 合成模板的唯一来源是 `fixtures/mock/products.json`，与前端模拟适配层共用同一份夹具。
 * 数据明确标注 synthetic，不代表真实裁判哨或服装款式、尺寸或已发布商品。
 */
function loadSyntheticContext(): EditingContext {
  const fixturePath = path.resolve('fixtures/mock/products.json')
  const fixture = JSON.parse(readFileSync(fixturePath, 'utf8')) as { contexts?: Record<string, unknown> }
  const context = fixture.contexts?.['synthetic-plane']
  if (context === undefined) {
    throw new Error('fixtures/mock/products.json 缺少 synthetic-plane 合成模板')
  }
  const editingContext = parseEditingContext(context)
  if (editingContext.product.productId !== 'synthetic-plane') {
    throw new Error('fixtures/mock/products.json 的合成模板编号与夹具键不一致')
  }
  return editingContext
}

export const SYNTHETIC_CONTEXT: EditingContext = loadSyntheticContext()
