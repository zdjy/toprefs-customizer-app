import { test, expect } from 'vitest'
import { reserveFreePort, startApi } from './support/api-process'

test('mall-mode', async () => {
  const api = await startApi({ API_PORT: String(await reserveFreePort()), ENABLE_MALL_MOCK: '1' })
  const base = api.baseUrl + '/api/v1/'
  function call(path: string, body?: object, cookie = '', method = body ? 'POST' : 'GET') {
    return fetch(base + path, {
      method, body: JSON.stringify(body),
      headers: { origin: api.baseUrl, cookie, 'Content-Type': 'application/json', 'X-Mall-Action': 'same-origin' },
    })
  }
  try {
    expect((await call('mall/products/1001')).status).toBe(200)
    expect((await fetch(base+'session',{headers:{origin:'https://example.invalid'}})).status).toBe(403)
    expect((await call('editing-contexts',{productId:'synthetic-plane'})).status).toBe(404)
    const off = await startApi({API_PORT:String(await reserveFreePort()),ENABLE_MALL_MOCK:'0'})
    try {
      expect((await fetch(off.baseUrl+'/api/v1/session',{method:'POST'})).status).toBe(404)
      expect((await fetch(off.baseUrl+'/api/v1/mall/products')).status).toBe(404)
    } finally { await off.stop() }
  } finally {
    await api.stop()
  }
}, 45000)
