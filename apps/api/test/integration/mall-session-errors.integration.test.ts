import { test, expect } from 'vitest'
import { reserveFreePort, startApi } from './support/api-process'

test('mall-session-errors', async () => {
  const api = await startApi({ API_PORT: String(await reserveFreePort()), ENABLE_MALL_MOCK: '1' })
  const base = api.baseUrl + '/api/v1/'
  function call(path: string, body?: object, cookie = '', method = body ? 'POST' : 'GET') {
    return fetch(base + path, {
      method, body: JSON.stringify(body),
      headers: { origin: api.baseUrl, cookie, 'Content-Type': 'application/json', 'X-Mall-Action': 'same-origin' },
    })
  }
  try {
    for (const login of ['demo-none','demo-disabled','demo-a','demo-timeout']) {
      const password = login === 'demo-a' ? 'wrong' : login+'-test'
      const response = await call('session',{identifier:login,password})
      expect(response.status).toBe(login==='demo-timeout'?504:401)
      expect(response.headers.has('set-cookie')).toBe(false)
      expect(response.headers.get('cache-control')).toBe('no-store')
      expect(await response.text()).not.toContain(login)
    }
  } finally {
    await api.stop()
  }
}, 45000)
