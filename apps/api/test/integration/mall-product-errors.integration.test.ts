import { test, expect } from 'vitest'
import { reserveFreePort, startApi } from './support/api-process'

test('mall-product-errors', async () => {
  const api = await startApi({ API_PORT: String(await reserveFreePort()), ENABLE_MALL_MOCK: '1' })
  const base = api.baseUrl + '/api/v1/'
  function call(path: string, body?: object, cookie = '', method = body ? 'POST' : 'GET') {
    return fetch(base + path, {
      method, body: JSON.stringify(body),
      headers: { origin: api.baseUrl, cookie, 'Content-Type': 'application/json', 'X-Mall-Action': 'same-origin' },
    })
  }
  try {
    for (const [productId,status] of Object.entries({'1003':410,'1004':409,'1005':504,'9999':404})) {
      expect((await call('mall/products/'+productId)).status).toBe(status)
      expect((await call('mall/editing-contexts',{productId,variantId:'11'})).status).toBe(status)
    }
  } finally {
    await api.stop()
  }
}, 45000)
