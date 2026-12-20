import { randomUUID } from 'node:crypto'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdir, rename, rmdir } from 'node:fs/promises'
import path from 'node:path'
import { expect, test } from 'vitest'
import { Pool } from 'pg'
import { loadApiSettings } from '../../src/config/env'
import { emptyEditorDocument, objectValue, parseEditingContext } from '@toprefs-customizer/design-core'
import { practiceInput } from '../../src/local-mall/practice-input'
import { reserveFreePort, startApi } from './support/api-process'

test('本机负责人、控制记录中断重入、撤权和账号份数', async () => {
  const root = path.resolve(__dirname, '../../../..')
  const control = path.join(process.env.PRODUCT_STORAGE_DIR!, 'practice-control')
  const open = async () => startApi({ API_PORT: String(await reserveFreePort()) })
  let api = await open()
  type Headers = Record<string, string>
  async function call(route: string, headers: Headers, body?: object, status = 200) {
    const response = await fetch(api.baseUrl + '/api/' + route, { method: body ? 'POST' : 'GET',
      headers: { origin: api.baseUrl, 'Content-Type': 'application/json', 'X-Mall-Action': 'same-origin', ...headers },
      body: body && JSON.stringify(body) })
    expect(response.status, route).toBe(status)
    expect(response.headers.get('cache-control')).toContain('no-store')
    const payload = objectValue(await response.json())
    expect(JSON.stringify(payload)).not.toMatch(/password|cookie|token|verifiedPhone|passwordHash|@example|practice-control/i)
    expect(payload.ok).toBe(status === 200)
    return { response, error: payload.error, data: status === 200 ? objectValue(payload.data) : {} }
  }
  async function login(id: string) {
    const { response, data } = await call('v1/session', {}, practiceInput('demo-' + id))
    return { Cookie: response.headers.get('set-cookie')!.split(';')[0], 'X-Expected-Account': String(data.id), 'X-Admin-Version': '1' }
  }
  const initialize = () => promisify(execFile)(process.execPath, ['tools/practice-owner.cjs', '101', '--confirm'], { cwd: root })
  const admin = 'v1/admin/'
  const change = admin + 'administrators'
  try {
    await call(admin + 'access', {}, undefined, 401)
    let owner = await login('a')
    let user = await login('b')
    await call(admin + 'access', owner, undefined, 403)
    const attempts = await Promise.allSettled([initialize(), initialize()])
    expect(attempts.filter(attempt => attempt.status === 'fulfilled')).toHaveLength(1)
    expect((await call(admin + 'access', owner)).data).toEqual({ account: 101, role: 'owner', version: 1 })
    const grant = { account: 102, action: 'grant', expectedVersion: 0, operationId: randomUUID() }
    const submitted = await Promise.all([call(change, owner, grant), call(change, owner, grant)])
    expect(submitted.some(result => result.data.status === 'succeeded')).toBe(true)
    expect((await call(admin + 'access', user)).data.role).toBe('administrator')
    await call(change, user, { ...grant, account: 101 }, 403)
    await call(change, owner, { ...grant, action: 'revoke' }, 409)
    const quota = admin + 'limits'
    await call(quota, user, { account: null, limit: 2 })
    await call(quota, user, { account: 101, limit: 4 })
    expect((await call('v2/design-usage', owner)).data.limit).toBe(4)
    await call(quota, user, { account: 101, limit: null })
    expect((await call('v2/design-usage', owner)).data.limit).toBe(2)
    const created = objectValue((await call('v2/editing-contexts', {}, { productId: '1', variantId: '2' })).data)
    const saved = (await call('v2/designs', owner, { contextId: created.contextId, expectedRevision: 0,
      operationId: randomUUID(), designName: '练习作品', document: emptyEditorDocument(parseEditingContext(created.context)) })).data
    await call('v2/designs/' + saved.designId, user, undefined, 404)
    async function newDesign() {
      const opened = (await call('v2/editing-contexts', {}, { productId: '1', variantId: '2' })).data
      return { contextId: opened.contextId, expectedRevision: 0, operationId: randomUUID(),
        designName: '并发份数', document: emptyEditorDocument(parseEditingContext(opened.context)) }
    }
    await call(quota, user, { account: null, limit: 100 })
    await call('v2/designs', owner, await newDesign())
    await call('v2/designs', owner, await newDesign())
    await call(quota, user, { account: null, limit: 2 })
    expect((await call('v2/design-usage', owner)).data).toEqual({ used: 3, limit: 2 })
    await call(quota, user, { account: 101, limit: 4 })
    expect((await call('v2/design-usage', owner)).data).toEqual({ used: 3, limit: 4 })
    const candidates = await Promise.all([newDesign(), newDesign()])
    const responses = await Promise.all(candidates.map(body => fetch(api.baseUrl + '/api/v2/designs', {
      method: 'POST', headers: { ...owner, origin: api.baseUrl, 'Content-Type': 'application/json', 'X-Mall-Action': 'same-origin' },
      body: JSON.stringify(body),
    })))
    expect(responses.map(response => response.status).sort()).toEqual([200, 409])
    expect((await call('v2/design-usage', owner)).data).toEqual({ used: 4, limit: 4 })
    await call(quota, user, { account: 101, limit: null })
    expect((await call('v2/design-usage', owner)).data).toEqual({ used: 4, limit: 2 })
    await call('v2/designs', owner, await newDesign(), 409)
    const copy = (await call('v2/designs/' + saved.designId + '/copy-context', owner, {})).data
    const savedInput = { document: emptyEditorDocument(parseEditingContext(created.context)), designName: '满额更新' }
    await call('v2/designs', owner, { ...savedInput, contextId: copy.contextId, operationId: randomUUID(), expectedRevision: 0 }, 409)
    const updated = await fetch(api.baseUrl + '/api/v2/designs/' + saved.designId, { method: 'PUT',
      headers: { ...owner, origin: api.baseUrl, 'Content-Type': 'application/json', 'X-Mall-Action': 'same-origin' },
      body: JSON.stringify({ ...savedInput, contextId: created.contextId, operationId: randomUUID(), expectedRevision: 1 }) })
    expect(updated.status).toBe(200)
    const writes = { ...owner, origin: api.baseUrl, 'Content-Type': 'application/json', 'X-Mall-Action': 'same-origin' }
    const stale = await fetch(api.baseUrl + '/api/v2/designs/' + saved.designId, { method: 'PUT', headers: writes,
      body: JSON.stringify({ ...savedInput, contextId: created.contextId, operationId: randomUUID(), expectedRevision: 1 }) })
    expect(stale.status).toBe(409)
    const fork = (await call('v2/designs/' + saved.designId + '/copy-context', owner, {})).data
    const denied = await call('v2/designs', owner, { ...savedInput, contextId: fork.contextId, operationId: randomUUID(), expectedRevision: 0 }, 409)
    expect(denied.error).toMatchObject({ details: { reason: 'design_limit' } })
    expect((await call('v2/designs/' + saved.designId, owner)).data.revision).toBe(2)
    const effect = (await call('v1/exports', owner, { purpose: 'effect', designId: saved.designId, revision: 2, operationId: randomUUID() })).data
    const jobPath = 'v1/exports/' + effect.jobId
    await expect.poll(async () => (await call(jobPath, owner)).data.status, { timeout: 30000 }).toBe('succeeded')
    const file = await fetch(api.baseUrl + '/api/' + jobPath + '/download', { method: 'POST', headers: writes,
      body: JSON.stringify({ key: 'overview' }) })
    expect(file.status).toBe(200)
    expect(Buffer.from(await file.arrayBuffer()).readUInt32BE()).toBe(0x89504e47)
    const task = (await call(admin + 'exports', user, { purpose: 'effect', designId: saved.designId,
      revision: 2, operationId: randomUUID() })).data
    const status = admin + 'exports/' + task.jobId
    await call('v1/exports/' + task.jobId, owner, undefined, 404)
    await call(status, owner, undefined, 404)
    const revoke = { ...grant, action: 'revoke', expectedVersion: 1, operationId: randomUUID() }
    await rename(control, control + '-offline')
    try {
      await call(change, owner, revoke, 403)
    } finally {
      await rename(control + '-offline', control)
    }
    const interruption = path.join(control, revoke.operationId + '.confirmation')
    await mkdir(interruption)
    try {
      expect((await call(change, owner, revoke)).data.status).toBe('unknown')
      await call(status, user, undefined, 403)
    } finally {
      await rmdir(interruption)
    }
    await call(admin + 'accounts', user, undefined, 403)
    await api.stop()
    const { database } = loadApiSettings()
    const db = new Pool({ ...database, database: database.name })
    try {
      const aged = await db.query("update practice_audit set created_at = now() - interval '180 days' where action = 'initialize'")
      expect(aged.rowCount).toBe(1)
      api = await open()
      const expired = await db.query("select id from practice_audit where action = 'initialize'")
      expect(expired.rowCount).toBe(0)
    } finally { await db.end() }
    owner = await login('a')
    user = await login('b')
    expect((await call(admin + 'operations/' + revoke.operationId, owner)).data.status).toBe('unknown')
    expect((await call(change, owner, revoke)).data.status).toBe('succeeded')
    await call(admin + 'access', user, undefined, 403)
    await call('v2/designs', user)
    await call(change, owner, { ...grant, expectedVersion: 2, operationId: randomUUID() })
    await call(status, user, undefined, 403)
    user['X-Admin-Version'] = '3'
    await call(status, user, undefined, 404)
    await call(status + '/download', user, { key: 'overview' }, 404)
    const records = (await call(admin + 'operation-records', owner)).data.items
    expect(records).toEqual(expect.arrayContaining([expect.objectContaining({ action: 'grant', outcome: 'denied' }),
      expect.objectContaining({ action: 'revoke', outcome: 'succeeded' })]))
  } finally {
    await api.stop()
  }
}, 90000)
