import { randomUUID } from 'node:crypto'
import { rename, mkdir, rmdir } from 'node:fs/promises'
import path from 'node:path'
import { Pool } from 'pg'
import { expect, test } from 'vitest'
import { emptyEditorDocument, objectValue, parseEditingContext } from '@toprefs-customizer/design-core'
import { practiceInput } from '../../src/local-mall/practice-input'
import { loadApiSettings } from '../../src/config/env'
import { reserveFreePort, startApi } from './support/api-process'

test('客户与后台删除恢复共用份数、代次和控制记录', async () => {
  const api = await startApi({ API_PORT: String(await reserveFreePort()) })
  const { database, catalogDir } = loadApiSettings()
  const db = new Pool({ ...database, database: database.name })
  async function login(name: string) {
    const response = await fetch(api.baseUrl + '/api/v1/session', { method: 'POST', body: JSON.stringify(practiceInput(name)),
      headers: { origin: api.baseUrl, 'Content-Type': 'application/json', 'X-Mall-Action': 'same-origin' } })
    expect(response.status).toBe(200)
    const result = objectValue(await response.json())
    return { Cookie: response.headers.get('set-cookie')!.split(';')[0], 'X-Expected-Account': String(objectValue(result.data).id), 'X-Admin-Version': '1' }
  }
  try {
    const customer = await login('demo-b')
    const admin = await login('demo-a')
    async function call(route: string, body?: object, user = customer, status = 200, key = randomUUID()) {
      const response = await fetch(api.baseUrl + '/api/' + route, { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body),
        headers: { ...user, origin: api.baseUrl, 'Content-Type': 'application/json', 'X-Mall-Action': 'same-origin', 'Idempotency-Key': key } })
      const result = objectValue(await response.json())
      expect(response.status, route + JSON.stringify(result.error)).toBe(status)
      return status === 200 ? objectValue(result.data) : {}
    }
    const base = 'v2/designs'
    async function save() {
      const opened = await call('v2/editing-contexts', { productId: '1', variantId: '1' })
      const document = emptyEditorDocument(parseEditingContext(opened.context))
      return call(base, { document, operationId: randomUUID(), contextId: opened.contextId, expectedRevision: 0, designName: '练习稿' })
    }
    const { designId } = await save()
    const item = base + '/' + designId
    const managed = 'v2/admin/designs/' + designId
    const initial = { generation: 0, revision: 1 }
    const next = { generation: 1, revision: 1 }
    expect((await call(base)).items).toMatchObject([{ ...initial, designId }])
    const original = await call(item)
    const copy = await call(item + '/copy-context', {})
    const legacy = await call(item + '/copy-context', {})
    await db.query('update editing_contexts set copy_source=null where id=$1', [legacy.contextId])
    await call(item + '/trash', { ...initial, revision: 2 }, customer, 409)
    const job = await call('v1/exports', { designId, purpose: 'effect', operationId: randomUUID(), revision: 1 })
    const route = 'v1/exports/' + job.jobId
    await expect.poll(async () => (await call(route)).status, { timeout: 20000 }).toBe('succeeded')
    await call(item, undefined, admin, 404)
    await call(managed + '/trash', initial, customer, 403)
    expect((await db.query('select count(*)::int as total from practice_audit where target = $1 and outcome = $2', [designId, 'denied'])).rows[0].total).toBe(1)
    const key = randomUUID()
    const remove = () => call(item + '/trash', initial, customer, 200, key)
    const directory = path.join(catalogDir!, 'practice-control')
    await rename(directory, directory + '-offline')
    try {
      expect(await remove()).toMatchObject({ status: 'unknown' })
      await call(item, undefined, customer, 404)
      expect((await call(base + '/trash')).pending).toMatchObject({ key, id: designId, action: 'trash' })
      await call(route, undefined, customer, 404)
      await call(route + '/download', { key: 'face-0' }, customer, 404)
      expect(await call(base + '/trash/operations/' + key)).toMatchObject({ status: 'unknown' })
    } finally { await rename(directory + '-offline', directory) }
    expect(await remove()).toMatchObject({ status: 'succeeded' })
    const bin = await call(base + '/trash')
    expect(bin.items).toMatchObject([{ ...next, source: 'customer', canRestore: true, used: 0 }])
    const entry = objectValue((bin.items as unknown[])[0])
    expect(Date.parse(String(entry.expiresAt)) - Date.parse(String(entry.deletedAt))).toBe(720 * 3600000)
    await remove()
    expect(await call(base + '/trash')).toEqual(bin)
    expect((await call(base)).items).toEqual([])
    await call(item + '/copy-context', {}, customer, 404)
    await call(base, { contextId: legacy.contextId, expectedRevision: 0, operationId: randomUUID(), document: original.document }, customer, 409)
    await call(base, { contextId: copy.contextId, expectedRevision: 0, operationId: randomUUID(), document: original.document }, customer, 404)
    await call(item + '/thumbnail?revision=1', undefined, customer, 404)
    await call('v1/admin/designs/' + designId, undefined, admin, 404)
    await call('v1/admin/limits', { account: null, limit: 1 }, admin)
    const other = await save()
    expect(await call(item + '/restore', next)).toMatchObject({ status: 'full' })
    expect(await call(managed + '/restore', next, admin)).toMatchObject({ status: 'full' })
    await call(base + '/' + other.designId + '/trash', initial)
    const recoveryKey = randomUUID()
    const resume = () => call(item + '/restore', next, customer, 200, recoveryKey)
    const confirmation = path.join(directory, 'design-' + recoveryKey + '.confirmation')
    await mkdir(confirmation)
    try {
      expect(await resume()).toMatchObject({ status: 'unknown' })
      expect(await call('v2/design-usage')).toMatchObject({ used: 1 })
      await call(item, undefined, customer, 404)
      expect((await call(base + '/trash')).pending).toMatchObject({ key: recoveryKey, action: 'restore' })
      expect(await call(base + '/trash/operations/' + recoveryKey)).toMatchObject({ status: 'unknown' })
    } finally { await rmdir(confirmation) }
    expect(await resume()).toMatchObject({ status: 'succeeded' })
    await remove()
    expect(await call(item)).toEqual(original)
    await rename(confirmation, confirmation + '.offline')
    try {
      expect(await call(base + '/trash/operations/' + recoveryKey)).toMatchObject({ status: 'unknown' })
      await call(item, undefined, customer, 404)
      await call(route, undefined, customer, 404)
      await call(item + '/trash', next, customer, 404)
    } finally { await rename(confirmation + '.offline', confirmation) }
    const grant = 'v1/admin/administrators'
    await call(grant, { account: 102, action: 'grant', expectedVersion: 0, operationId: randomUUID() }, admin)
    const takeover = randomUUID()
    const intent = path.join(directory, 'design-' + takeover + '.intent')
    await mkdir(intent)
    try {
      expect(await call(managed + '/trash', next, customer, 200, takeover)).toMatchObject({ status: 'unknown' })
    } finally { await rmdir(intent) }
    await call(grant, { account: 102, action: 'revoke', expectedVersion: 1, operationId: randomUUID() }, admin)
    await call(managed + '/trash', next, customer, 403, takeover)
    expect((await call('v2/admin/designs/trash', undefined, admin)).pending).toMatchObject({ key: takeover })
    expect(await call(managed + '/trash', next, admin, 200, takeover)).toMatchObject({ status: 'succeeded' })
    const second = { generation: 2, revision: 1 }
    await call(item + '/restore', next, customer, 409)
    await call(item + '/restore', second, customer, 403)
    expect((await call(base + '/trash')).items).toContainEqual(expect.objectContaining({ designId, canRestore: false, source: 'admin' }))
    const concurrent = await Promise.all([call(managed + '/restore', second, admin), call(base + '/' + other.designId + '/restore', next)])
    expect(concurrent.map(result => result.status).sort()).toEqual(['full', 'succeeded'])
    if (concurrent[0].status === 'succeeded') await call(managed + '/trash', second, admin)
    const latest = { generation: concurrent[0].status === 'succeeded' ? 3 : 2, revision: 1 }
    const lock = await db.connect()
    const deadlineKey = randomUUID()
    try {
      await lock.query('begin')
      await lock.query('select pg_advisory_xact_lock(hashtext(owner)) from designs where id=$1', [designId])
      const queued = call(managed + '/restore', latest, admin, 200, deadlineKey)
      await expect.poll(async () => (await db.query('select pending from designs where id=$1', [designId])).rows[0].pending).toBe(deadlineKey)
      await lock.query('update designs set expires_at = clock_timestamp() where id = $1', [designId])
      await lock.query('commit')
      expect(await queued).toMatchObject({ status: 'expired' })
    } finally {
      await lock.query('rollback')
      lock.release()
    }
    expect((await db.query('select count(*)::int as total from practice_audit where target = $1 and outcome = $2', [designId, 'succeeded'])).rows[0].total).toBe(latest.generation === 3 ? 3 : 1)
  } finally {
    await db.end()
    await api.stop()
  }
}, 60000)
