import { expect, test } from 'vitest'
import { reserveFreePort, startApi } from './support/api-process'

test('anonymous session check is read-only, unavailable and not cached', async () => {
  const api = await startApi({ API_PORT: String(await reserveFreePort()), ENABLE_TECHNICAL_CHECKS: '0' })
  try {
    const url = `${api.baseUrl}/api/v1/session`
    for (const query of ['', '?extra=unused']) {
      const response = await fetch(url + query)
      expect(response.status).toBe(query ? 400 : 200)
      expect(response.headers.get('cache-control')).toContain('no-store')
      expect(response.headers.has('set-cookie')).toBe(false)
      const requestId = response.headers.get('x-request-id')
      expect(requestId).toBeTruthy()
      const meta = { requestId, serverTime: expect.any(String) }
      expect(await response.json()).toEqual(query
        ? { ok: false, error: { code: 'invalid_request', message: expect.any(String) }, meta }
        : { ok: true, data: { status: 'unavailable' }, meta })
    }
  } finally {
    await api.stop()
  }
})
