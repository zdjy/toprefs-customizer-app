import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { cp, rename, writeFile } from 'node:fs/promises'
import { createInterface } from 'node:readline'
import { Readable } from 'node:stream'
import path from 'node:path'
import { Pool } from 'pg'
import { expect, test } from 'vitest'
import type { ProductDraft } from '@toprefs-customizer/contracts'
import { emptyEditorDocument, objectValue, parseEditingContext } from '@toprefs-customizer/design-core'
import { practiceInput } from '../../src/local-mall/practice-input'
import { loadApiSettings } from '../../src/config/env'
import { reserveFreePort, startApi } from './support/api-process'

test('下架和重新上架按序号生效，旧稿沿用原模板', async () => {
  const api = await startApi({ API_PORT: String(await reserveFreePort()) })
  const { database } = loadApiSettings()
  const db = new Pool({ ...database, database: database.name })
  const base = 'v1/admin/products'
  let owner: Record<string, string> = {}
  async function call(route: string, body?: object, status = 200, headers = owner) {
    const response = await fetch(api.baseUrl + '/api/' + route, {
      method: route.endsWith('/draft') || (body && route.startsWith('v2/designs/') && route.split('/').length === 3) ? 'PUT' : body ? 'POST' : 'GET', body: body && JSON.stringify(body),
      headers: { origin: api.baseUrl, 'Content-Type': 'application/json', 'X-Mall-Action': 'same-origin', ...headers },
    })
    const payload = objectValue(await response.json())
    expect(response.status, route + ' ' + JSON.stringify(payload.error)).toBe(status)
    if (route.startsWith('v1/admin')) {
      expect(response.headers.get('cache-control')).toContain('no-store')
      expect(Object.keys(payload).sort()).toEqual(status === 200 ? ['data', 'meta', 'ok'] : ['error', 'meta', 'ok'])
      expect(payload.meta).toEqual({ requestId: response.headers.get('x-request-id'), serverTime: expect.any(String) })
      if (status !== 200) {
        const error = objectValue(payload.error)
        expect(error).toEqual({ code: expect.any(String), message: expect.any(String),
          ...(error.details ? { details: { reason: expect.any(String) } } : {}) })
      }
    }
    expect(JSON.stringify(payload)).not.toMatch(/password|cookie|token|verifiedPhone|practice-control|draft-assets/i)
    expect(payload.ok).toBe(status === 200)
    return { response, data: status === 200 ? objectValue(payload.data) : {} }
  }
  async function login(account: string) {
    const { response, data } = await call('v1/session', practiceInput(account), 200, {})
    return { Cookie: response.headers.get('set-cookie')!.split(';')[0], 'X-Expected-Account': String(data.id), 'X-Admin-Version': '1' }
  }
  try {
    owner = await login('demo-a')
    const customer = await login('demo-b')
    const draft = { ...(await call(base)).data.template as ProductDraft, name: '上下架双面练习板' }
    const first = (await call(base, { draft, expectedRevision: 0, operationId: randomUUID() })).data
    const product = base + '/' + first.id
    const state = product + '/availability'
    const start = async () => (await call(product + '/checks', { revision: 1, digest: first.digest, operationId: randomUUID() })).data
    const publish = async (check: Record<string, unknown>, expectedVersion: unknown, status = 200) => (await call(product + '/publish', {
      checkId: check.checkId, operationId: randomUUID(), revision: 1, digest: first.digest, expectedVersion,
      confirmed: true, listOnFirstPublish: expectedVersion === null,
    }, status)).data
    await call(state, undefined, 404)
    const check = await start()
    const external = check.productId
    const published = await publish(check, null)
    const initial = (await call(state)).data
    expect(initial).toEqual({ id: first.id, name: draft.name, version: published.version, listed: true, availabilityRevision: 1, productId: external })
    expect((await call(base + '/published')).data).toEqual({ items: [initial] })
    const pathToState = api.baseUrl + '/api/v2/products/' + external + '/availability'
    const selection = { productId: external, variantId: '1' }
    const opened = (await call('v2/editing-contexts', selection)).data
    const design = { contextId: opened.contextId, expectedRevision: 0, operationId: randomUUID(),
      document: emptyEditorDocument(parseEditingContext(opened.context)) }
    const saved = (await call('v2/designs', design)).data
    const stale = await start()
    const hide = { operationId: randomUUID(), expectedVersion: initial.version, expectedAvailabilityRevision: 1, listed: false, confirmed: true }
    const grant = 'v1/admin/administrators'
    await call(state, hide, 403, customer)
    await call(grant, { account: 102, action: 'grant', expectedVersion: 0, operationId: randomUUID() })
    await call(state, { ...hide, confirmed: false }, 400)
    await call(state, { ...hide, other: 1 }, 400)
    const response = await fetch(pathToState + '/events', { signal: AbortSignal.timeout(30000) })
    expect(response.headers.get('content-type')).toContain('text/event-stream')
    expect(response.headers.get('cache-control')).toContain('no-store')
    const stream = Readable.fromWeb(response.body!)
    const lines = createInterface({ input: stream })[Symbol.asyncIterator]()
    async function expectEvent(revision: number, listed: boolean) {
      while (true) {
        const line = await lines.next()
        if (line.done) throw Error('商品状态流提前关闭')
        if (!line.value) continue
        expect(line.value.startsWith('data: ')).toBe(true)
        const event = JSON.parse(line.value.slice(6))
        if (event.availabilityRevision < revision) continue
        expect(event).toEqual({ productId: external, version: published.version, availabilityRevision: revision, listed })
        return
      }
    }
    await expectEvent(1, true)
    const [left, right] = await Promise.all([call(state, hide, 200, customer), call(state, hide, 200, customer)])
    await expectEvent(2, false)
    expect(left.data).toEqual(right.data)
    expect(left.data).toEqual({ operationId: hide.operationId, status: 'succeeded', version: initial.version, listed: false, availabilityRevision: 2 })
    const receipt = 'v1/admin/operations/' + hide.operationId + '?action=availability'
    expect((await call(receipt, undefined, 200, customer)).data).toEqual(left.data)
    expect((await call(receipt)).data.status).toBe('uncommitted')
    await call(state, { ...hide, listed: true }, 409, customer)
    await call(state, { ...hide, operationId: randomUUID() }, 409)
    await call(grant, { account: 102, action: 'revoke', expectedVersion: 1, operationId: randomUUID() })
    await call(receipt, undefined, 403, customer)
    await call(state, hide, 403, customer)
    expect((await call('v2/products?q=' + external)).data.items).toEqual([])
    await call('v2/products/' + external, undefined, 410)
    await call('v2/editing-contexts', selection, 410)
    await call('v2/designs', { ...design, operationId: randomUUID() }, 410)
    await call('v2/designs/' + saved.designId, { ...design, expectedRevision: 1, operationId: randomUUID() }, 410)
    await call('v2/designs/' + saved.designId + '/copy-context', {}, 410)
    expect((await call('v2/designs/' + saved.designId)).data).toMatchObject({ revision: 1, listed: false })
    const lifecycle = 'v2/designs/' + saved.designId
    const mutate = (action: string, generation: number) => call(lifecycle + '/' + action, { generation, revision: 1 }, 200,
      { ...owner, 'Idempotency-Key': randomUUID() })
    expect((await mutate('trash', 0)).data.status).toBe('succeeded')
    expect((await mutate('restore', 1)).data.status).toBe('succeeded')
    expect((await call(lifecycle)).data).toMatchObject({ listed: false, context: opened.context })
    await call(lifecycle + '/copy-context', {}, 410)
    expect((await mutate('trash', 1)).data.status).toBe('succeeded')
    const show = { ...hide, operationId: randomUUID(), listed: true, expectedAvailabilityRevision: 2 }
    const photos = (await db.query('select photos from publication_checks where id=$1', [published.version])).rows[0].photos
    const file = path.join(loadApiSettings().catalogDir!, 'publication-checks', String(published.version), photos[0])
    await rename(file, file + '.missing')
    try {
      await call(state, show, 503)
      expect((await call(state)).data.listed).toBe(false)
    } finally { await rename(file + '.missing', file) }
    await call(state, show)
    await expectEvent(3, true)
    stream.destroy()
    await call(lifecycle, undefined, 404)
    expect((await mutate('restore', 2)).data.status).toBe('succeeded')
    expect((await call(product + '/checks/' + stale.checkId)).data.status).toBe('expired')
    await publish(stale, initial.version, 409)
    await call(state, { ...hide, operationId: randomUUID(), expectedAvailabilityRevision: 3 })
    const newer = await publish(await start(), initial.version)
    expect(newer.listed).toBe(false)
    await call(state, { ...show, operationId: randomUUID(), expectedVersion: newer.version, expectedAvailabilityRevision: 5 })
    const reopened = (await call('v2/designs/' + saved.designId)).data
    expect(reopened.context).toEqual(opened.context)
    expect(reopened.listed).toBe(true)
    await call('v2/designs/' + saved.designId, { ...design, operationId: randomUUID(), expectedRevision: 1 })
    await call('v2/designs/' + saved.designId + '/copy-context', {})
    const fresh = (await call('v2/editing-contexts', selection)).data
    expect(parseEditingContext(fresh.context).product.id).toBe(newer.version)
    const events = await db.query("select * from practice_audit where correlation=$1 and action='availability' and outcome='succeeded'", [hide.operationId])
    expect(events.rowCount).toBe(1)
    // The scenario imports the same snapshot twice before starting the API.
    const imported = async () => (await call('v2/products/6/availability')).data
    const before = await imported()
    expect(before).toMatchObject({ listed: true, availabilityRevision: 1 })
    const root = path.resolve(__dirname, '../../../..')
    const cwd = path.join(loadApiSettings().catalogDir!, 'import-case')
    const fixtures = 'fixtures/mock'
    await cp(path.join(root, fixtures), path.join(cwd, fixtures), { recursive: true })
    await writeFile(path.join(cwd, fixtures, 'mall/tmart/offline.json'), JSON.stringify({
      catalog: { ok: true, products: [{ id: 6 }], categories: [] }, details: { '6': { status: 404, error: 'not_found' } },
    }))
    const runImport = (args: string[]) => execFileSync(process.execPath, [path.join(root, 'tools/import-catalog.cjs'), '--test', ...args], { cwd })
    runImport(['--offline'])
    expect(await imported()).toEqual({ ...before, listed: false, availabilityRevision: 2 })
    runImport([])
    const after = await imported()
    expect(after).toMatchObject({ listed: false, availabilityRevision: 3 })
    expect(after.version).not.toBe(before.version)
  } finally {
    await api.stop()
    await db.end()
  }
}, 180000)
