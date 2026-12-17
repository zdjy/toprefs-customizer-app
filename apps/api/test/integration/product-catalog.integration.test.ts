import { expect, test } from 'vitest'
import { reserveFreePort, startApi } from './support/api-process'

test('product-catalog: 关闭模拟登录后仍可按商品号查询已导入的商品', async () => {
  const api = await startApi({ API_PORT: String(await reserveFreePort()), ENABLE_MALL_MOCK: '0', ENABLE_PRODUCT_CATALOG: '1' })
  try {
    const response = await fetch(api.baseUrl + '/api/v1/products/1')
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ ok: true, data: { id: '1', name: 'FOX40 FIZIUN CMG' } })
  } finally {
    await api.stop()
  }
})
