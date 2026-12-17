import { test, expect } from 'vitest'
import { reserveFreePort, startApi } from './support/api-process'

test('mall-variants', async () => {
  const api = await startApi({ API_PORT: String(await reserveFreePort()), ENABLE_MALL_MOCK: '1' })
  const base = api.baseUrl + '/api/v1/'
  function call(path: string, body?: object, cookie = '', method = body ? 'POST' : 'GET') {
    return fetch(base + path, {
      method, body: JSON.stringify(body),
      headers: { origin: api.baseUrl, cookie, 'Content-Type': 'application/json', 'X-Mall-Action': 'same-origin' },
    })
  }
  try {
    const path = 'mall/editing-contexts'
    for (const variantId of ['21','22','23']) {
      const result = await call(path,{productId:'1002',variantId})
      expect(await result.json()).toMatchObject({data:{variantId,context:{product:{id:'synthetic-plane-v1'}}}})
    }
    for (const variantId of ['11','24','']) expect((await call(path,{productId:'1002',variantId})).status).toBe(400)
    expect((await call(path,{productId:'1002',variantId:'23',template:'other'})).status).toBe(400)
  } finally {
    await api.stop()
  }
}, 45000)
