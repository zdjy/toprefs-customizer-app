import { test, expect } from 'vitest'
import { reserveFreePort, startApi } from './support/api-process'

test('mall-session', async () => {
  const api = await startApi({ API_PORT: String(await reserveFreePort()), ENABLE_MALL_MOCK: '1' })
  const base = api.baseUrl + '/api/v1/'
  function call(path: string, body?: object, cookie = '', method = body ? 'POST' : 'GET') {
    return fetch(base + path, {
      method, body: JSON.stringify(body),
      headers: { origin: api.baseUrl, cookie, 'Content-Type': 'application/json', 'X-Mall-Action': 'same-origin' },
    })
  }
  try {
    const body = {identifier:'demo-a',password:'demo-a-test'}
    expect((await fetch(base+'session',{method:'POST',headers:{origin:api.baseUrl}})).status).toBe(403)
    const create = async (cookie = '', user = body) => {
      const response = await call('session',user,cookie)
      expect(response.status).toBe(200)
      expect(response.headers.get('cache-control')).toBe('no-store')
      const header = response.headers.get('set-cookie') ?? ''
      expect(header.includes('HttpOnly') && header.includes('SameSite=Strict')).toBe(true)
      return header.split(';')[0]
    }
    const first = await create()
    const independent = await create()
    const second = await create(first,{identifier:'demo-b',password:'demo-b-test'})
    const read = async (key:string) => (await call('session',undefined,key)).json()
    expect(await read(first)).toMatchObject({data:{status:'expired'}})
    const stale = await fetch(base+'session', { method:'DELETE', headers: {
      cookie: second, origin: api.baseUrl, 'X-Mall-Action':'same-origin', 'X-Mall-Attempt':crypto.randomUUID(),
    } })
    expect(stale.headers.has('set-cookie')).toBe(false)
    expect(stale.headers.get('cache-control')).toBe('no-store')
    expect(await read(second)).toMatchObject({data:{name:'练习客户 B'}})
    await call('session',undefined,second,'DELETE')
    expect(await read(second)).toMatchObject({data:{status:'expired'}})
    expect(await read(independent)).toMatchObject({data:{name:'练习客户 A'}})
    expect(api.output.join('').includes(body.password)).toBe(false)
  } finally {
    await api.stop()
  }
}, 45000)
