import { objectValue } from '@toprefs-customizer/design-core'
import { expect, test } from 'vitest'
import { randomUUID } from 'node:crypto'
import { Pool } from 'pg'
import { loadApiSettings } from '../../src/config/env'
import { ownerKey } from '../../src/session/identity'
import { reserveFreePort, startApi } from './support/api-process'

test('D10：取消换号保持原身份，限流、停用、核验故障均停止操作', async () => {
  const config = loadApiSettings().database
  if (process.env.NODE_ENV !== 'test' || config.port !== Number(process.env.TEST_DB_PORT) || !loadApiSettings().catalogDir?.includes('catalog-test-') || config.name !== 'customizer_test' || config.host !== '127.0.0.1') throw Error('需要隔离测试库')
  const pool = new Pool({ ...config, database: config.name })
  const api = await startApi({ API_PORT: String(await reserveFreePort()), ENABLE_MALL_MOCK: '1' })
  try {
    expect(ownerKey('tmart', 101)).not.toEqual(ownerKey('local-tmart', 101))
    expect(ownerKey('local-tmart', 101)).toBe('mock:a')
    const base = api.baseUrl + '/api/v1/'
    const origin = api.baseUrl
    const action = { origin, 'X-Mall-Action': 'same-origin', 'content-type': 'application/json' }
    const login = (identifier: string, extra: Record<string,string> = {}) => fetch(base + 'session', {
      method: 'POST', headers: { ...action, ...extra }, body: JSON.stringify({ identifier, password: identifier + '-test' }),
    })
    const first = await login('demo-a')
    expect(first.status).toBe(200)
    expect(first.headers.get('cache-control')).toContain('no-store')
    const response = objectValue(await first.json())
    expect(Object.keys(response).sort()).toEqual(['data','meta','ok'])
    expect(response.data).toEqual({ status: 'authenticated', id: 'a', name: '练习客户 A',
      membership: { label: '练习会员', active: true, expiresOn: null } })
    expect(JSON.stringify(response)).not.toMatch(/password|token|memberNumber|email|verifiedPhone|cookie/i)
    const cookie = first.headers.get('set-cookie')?.split(';')[0]
    if (!cookie) throw Error('缺少平台会话')
    const attempt = { cookie, 'X-Mall-Attempt': randomUUID() }
    const read = async () => (await fetch(base + 'session', { headers: { cookie } })).json()
    const save = () => fetch(base + 'designs', { method: 'POST', headers: { ...action, cookie, 'X-Expected-Account': 'a' }, body: '{}' })
    const lock = await pool.connect()
    let pending: Promise<Response | Error> | undefined
    try {
      await lock.query('begin')
      await lock.query('select external_id from local_mall_accounts where external_id = 102 for update')
      pending = login('demo-b', attempt).catch(() => new Error('换号请求中断'))
      // 从独立事务观察本连接阻塞的请求，避免重复读取持锁事务的统计快照。
      const blocker = (await lock.query('select pg_backend_pid() as pid')).rows[0].pid
      await expect.poll(async () => {
        const result = await pool.query(
          'select exists(select 1 from pg_stat_activity where datname=current_database() and $1::integer = any(pg_blocking_pids(pid))) as blocked',
          [blocker],
        )
        return result.rows[0].blocked
      }, { timeout: 2500, interval: 25 }).toBe(true)
      const cancel = await fetch(base + 'session', { method: 'DELETE', headers: { ...action, ...attempt } })
      expect(cancel.status).toBe(200)
      await lock.query('rollback')
      const cancelled = await pending
      if (cancelled instanceof Error) throw cancelled
      expect(cancelled.status).toBe(400)
      expect(cancelled.headers.has('set-cookie')).toBe(false)
      expect(await read()).toMatchObject({ data: { id: 'a', status: 'authenticated' } })
    } finally {
      await lock.query('rollback')
      lock.release()
      await pending
    }
    await pool.query("update local_mall_accounts set blocked_until=now()+interval '15 minutes' where external_id=102")
    const limited = await login('demo-b')
    expect(limited.status).toBe(429)
    expect(limited.headers.has('set-cookie')).toBe(false)
    expect(await limited.text()).not.toMatch(/demo-b|password|token|@example/)
    await pool.query('alter table local_mall_grants rename to unavailable_grants')
    try {
      const stopped = await save()
      expect(stopped.status).toBe(503)
      expect(stopped.headers.get('cache-control')).toContain('no-store')
      expect(await stopped.text()).not.toMatch(/grants|token|password|cookie/i)
    } finally { await pool.query('alter table unavailable_grants rename to local_mall_grants') }
    await pool.query('update local_mall_accounts set enabled=false where external_id=101')
    expect((await save()).status).toBe(401)
    expect(await read()).toMatchObject({ data: { status: 'expired' } })
    const logs = api.output.join('')
    expect(logs.includes(cookie)).toBe(false)
    expect(logs).not.toMatch(/@example[.]invalid|demo-[ab]-test|Bearer |mall_practice=|password_hash|verified_phone/i)
  } finally {
    await api.stop()
    try {
      await pool.query('update local_mall_accounts set blocked_until=null, enabled=true, failures=0 where external_id in (101,102)')
    } finally { await pool.end() }
  }
}, 30000)
