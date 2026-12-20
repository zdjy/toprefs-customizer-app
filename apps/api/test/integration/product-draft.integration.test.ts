import { createHash, randomUUID } from 'node:crypto'
import { readFile, writeFile, unlink } from 'node:fs/promises'
import path from 'node:path'
import sharp from 'sharp'
import { Pool } from 'pg'
import { loadApiSettings } from '../../src/config/env'
import type { ProductDraft } from '@toprefs-customizer/contracts'
import { expect, test } from 'vitest'
import { emptyEditorDocument, objectValue, parseEditingContext, sampleDocument } from '@toprefs-customizer/design-core'
import { practiceInput } from '../../src/local-mall/practice-input'
import { reserveFreePort, startApi } from './support/api-process'

test('商品草稿独立修订、重放与并发冲突', async () => {
  const open = async () => startApi({ API_PORT: String(await reserveFreePort()) })
  let api = await open()
  type Headers = Record<string, string>
  async function call(route: string, headers: Headers, body?: object, status = 200) {
    const response = await fetch(api.baseUrl + '/api/' + route, { method: route.endsWith('/draft') ? 'PUT' : body ? 'POST' : 'GET',
      headers: { origin: api.baseUrl, 'Content-Type': 'application/json', 'X-Mall-Action': 'same-origin', ...headers },
      body: body && JSON.stringify(body) })
    expect(response.status, route).toBe(status)
    expect(response.headers.get('cache-control')).toContain('no-store')
    const payload = objectValue(await response.json())
    expect(JSON.stringify(payload)).not.toMatch(/password|cookie|token|verifiedPhone|passwordHash|@example|practice-control|draft-assets/i)
    expect(Object.keys(payload).sort()).toEqual(status === 200 ? ['data', 'meta', 'ok'] : ['error', 'meta', 'ok'])
    expect(payload.meta).toEqual({ requestId: response.headers.get('x-request-id'), serverTime: expect.any(String) })
    expect(payload.ok).toBe(status === 200)
    return { response, error: payload.error, data: status === 200 ? objectValue(payload.data) : {} }
  }
  async function login(id: string) {
    const { response, data } = await call('v1/session', {}, practiceInput('demo-' + id))
    return { Cookie: response.headers.get('set-cookie')!.split(';')[0], 'X-Expected-Account': String(data.id), 'X-Admin-Version': '1' }
  }
  const { database } = loadApiSettings()
  const db = new Pool({ ...database, database: database.name })
  const pointers = async () => (await db.query('select product, version from product_publications order by product')).rows
  const route = 'v1/admin/products'
  try {
    let owner = await login('a')
    const customer = await login('b')
    const published = await pointers()
    const before = (await call('v2/products', {})).data
    await call(route, {}, undefined, 401)
    await call(route, customer, undefined, 403)
    await call(route, { ...owner, 'X-Admin-Version': '2' }, undefined, 403)
    const usage = (await call('v2/design-usage', owner)).data
    const initial = (await call(route, owner)).data
    expect(initial.items).toEqual([])
    const draft = { ...objectValue(initial.template), name: '双面练习板' }
    const input = { draft, operationId: randomUUID(), expectedRevision: 0 }
    await call(route, owner, { ...input, extra: 1 }, 400)
    await call(route, { ...owner, 'X-Mall-Action': '' }, input, 403)
    const created = (await call(route, owner, input)).data
    expect(created).toEqual({ id: expect.any(String), revision: 1, digest: expect.stringMatching(/^[a-f0-9]{64}$/), draft,
      publishedVersion: null, policy: initial.policy })
    expect((await call(route, owner, input)).data).toEqual(created)
    await call(route, owner, { ...input, draft: { ...draft, name: '其他' } }, 409)
    const detail = route + '/' + created.id
    expect((await call(detail, owner)).data).toEqual(created)
    const update = { expectedRevision: 1, operationId: randomUUID(), draft: { ...draft, name: '修改后' } }
    const saved = (await call(detail + '/draft', owner, update)).data
    expect(saved.revision).toBe(2)
    await call(detail + '/draft', owner, { ...update, operationId: randomUUID() }, 409)
    expect((await call(detail + '?revision=1', owner)).data).toEqual(created)
    expect((await call(detail, owner)).data).toEqual(saved)
    const preview = (revision: number, status = 200) => call(detail + '/preview', owner, { revision, operationId: randomUUID() }, status)
    const first = (await preview(1)).data
    expect(first).toEqual({ ...created, status: 'ready', previewId: expect.any(String), glyphs: expect.any(Array) })
    const invalid = structuredClone(created.draft) as ProductDraft
    const region = invalid.faces[0].regions[0]
    region.polygon.reverse()
    const [firstPoint, secondPoint] = region.polygon
    region.polygon.splice(0, 2, secondPoint, firstPoint)
    const change = (draft: ProductDraft, status = 200) => call(detail + '/draft', owner, { expectedRevision: 2, operationId: randomUUID(), draft }, status)
    expect((await change(invalid, 400)).error).toMatchObject({ details: { reason: 'faces.0.regions.0.polygon' } })
    const image = await sharp({ create: { width: 20, height: 20, channels: 3, background: 'green' } }).png().toBuffer()
    const upload = (bytes: Buffer, purpose: string) => fetch(api.baseUrl + '/api/' + detail + '/assets?purpose=' + purpose, {
      method: 'POST', headers: { ...owner, origin: api.baseUrl, 'X-Mall-Action': 'same-origin', 'Content-Type': 'application/octet-stream' }, body: new Uint8Array(bytes),
    })
    expect((await upload(Buffer.from('invalid'), 'region')).status).toBe(400)
    expect((await upload(image, 'customer')).status).toBe(400)
    const uploaded = await upload(image, 'template')
    expect(uploaded.status).toBe(200)
    expect(uploaded.headers.get('cache-control')).toContain('no-store')
    const asset = objectValue(await uploaded.json()).data as { id: string; digest: string; purpose: 'template' }
    expect(asset).toEqual({ id: expect.any(String), digest: createHash('sha256').update(image).digest('hex'), purpose: 'template' })
    const next = structuredClone(saved.draft) as ProductDraft
    next.assets = [{ ...asset, target: 'front' }]
    await change({ ...next, assets: [{ ...asset, target: 'front', purpose: 'preview' }] }, 400)
    const third = (await change(next)).data
    expect((await preview(3)).data).toMatchObject({ ...third, status: 'ready' })
    expect((await preview(1)).data.draft).toEqual(created.draft)
    const resource = detail + '/assets/' + asset.id + '?revision=3&purpose=template'
    const file = await fetch(api.baseUrl + '/api/' + resource, { headers: owner })
    expect(file.headers.get('cache-control')).toContain('no-store')
    expect(Buffer.from(await file.arrayBuffer())).toEqual(image)
    await call(resource.replace('revision=3', 'revision=1'), owner, undefined, 404)
    await call(resource, customer, undefined, 403)
    const access = 'v1/admin/administrators'
    await call(access, owner, { account: 102, action: 'grant', expectedVersion: 0, operationId: randomUUID() })
    expect((await call(route, customer)).data.items).toEqual([])
    await call(detail, customer, undefined, 404)
    await call(resource, customer, undefined, 404)
    await call(detail + '/preview', customer, { revision: 3, operationId: randomUUID() }, 404)
    await call(detail, { ...owner, 'X-Expected-Account': 'b' }, undefined, 403)
    const otherDraft = (await call(route, customer, { ...input, operationId: randomUUID() })).data
    await call(route + '/' + otherDraft.id + '/draft', customer, { draft: next, expectedRevision: 1, operationId: randomUUID() }, 400)
    await call(access, owner, { account: 102, action: 'revoke', expectedVersion: 1, operationId: randomUUID() })
    await call(route + '/' + otherDraft.id, customer, undefined, 403)
    const location = path.join(process.env.PRODUCT_STORAGE_DIR!, 'draft-assets', asset.id)
    const originalBytes = await readFile(location)
    await writeFile(location, 'damaged')
    await preview(3, 400)
    await unlink(location)
    await preview(3, 400)
    await writeFile(location, originalBytes)
    expect(api.output.join('')).not.toMatch(/draft-assets|双面练习板|mall_practice=/)
    await api.stop()
    api = await open()
    owner = await login('a')
    expect((await preview(3)).data.draft).toEqual(third.draft)
    expect((await call('v2/design-usage', owner)).data).toEqual(usage)
    expect((await call('v2/products', {})).data).toEqual(before)
    expect(await pointers()).toEqual(published)
    expect((await db.query('select count(*)::int as total from editing_contexts')).rows).toEqual([{ total: 0 }])
    expect((await call('v2/designs', owner)).data).toEqual({ items: [] })
    const settings = 'v1/admin/editing-policies'
    const context = async (headers: Headers) => {
      const result = (await call('v2/editing-contexts', headers, { productId: '1', variantId: '2' })).data
      return { contextId: result.contextId, context: parseEditingContext(result.context) }
    }
    const guest = await context({})
    const original = guest.context.policy
    expect(original).toMatchObject({ maxLayersPerRegion: 20, maxCharactersPerLayer: 100 })
    const document = emptyEditorDocument(guest.context)
    const text = sampleDocument('ABCDEFGHIJKLMNOPQRSTUVWXYZ').layers[0]
    for (let index = 0; index < 6; index++) document.regions[0].layers.push({ ...text, kind: 'text', id: 'text-' + index, fontSizeMm: 1, xMm: 1, yMm: 1 })
    const config = (account: number | null, expectedVersion: number, layers: number, characters: number) => ({
      account, expectedVersion, policy: { maxLayersPerRegion: layers, maxCharactersPerLayer: characters },
    })
    const global = config(null, 0, 10, 50)
    await call(settings, owner, config(null, 0, 21, 50), 400)
    const responses = await Promise.all([global, global].map(body => fetch(api.baseUrl + '/api/' + settings, {
      method: 'POST', headers: { ...owner, origin: api.baseUrl, 'Content-Type': 'application/json', 'X-Mall-Action': 'same-origin' }, body: JSON.stringify(body),
    })))
    expect(responses.map(response => response.status).sort()).toEqual([200, 409])
    const opened = await context(owner)
    expect(opened.context.policy).toMatchObject(global.policy)
    expect(opened.context.policy.id).not.toBe(original.id)
    const inputDesign = { expectedRevision: 0, document, designName: '策略固定样例' }
    const saveDesign = (contextId: unknown, status = 200) => call('v2/designs', owner, { ...inputDesign, contextId, operationId: randomUUID() }, status)
    const originalDesign = (await saveDesign(guest.contextId)).data
    const design = 'v2/designs/' + originalDesign.designId
    const copy = async () => (await call(design + '/copy-context', owner, {})).data
    expect((await copy()).policy).toEqual(opened.context.policy)
    const override = config(101, 0, 5, 25)
    const changed = (await call(settings, owner, override)).data
    expect(changed).toMatchObject({ version: 1, policy: override.policy })
    expect((await context(owner)).context.policy).toEqual(changed.policy)
    expect((await context({})).context.policy).toEqual(opened.context.policy)
    const limited = await copy()
    expect(limited.policy).toEqual(changed.policy)
    await saveDesign(limited.contextId, 400)
    await saveDesign(opened.contextId)
    const old = (await call(design, owner)).data
    expect(parseEditingContext(old.context).policy).toEqual(original)
    expect(old.document).toEqual(document)
    const issues = (await call('v1/admin/designs/' + originalDesign.designId, owner)).data.issues
    expect(issues).toHaveLength(7)
    expect(JSON.stringify(issues)).not.toContain(text.text)
    expect((await call(settings, owner, { account: 101, expectedVersion: 1, policy: null })).data).toEqual({ account: 101, version: 2, policy: null })
    expect((await context(owner)).context.policy).toEqual(opened.context.policy)
    expect((await copy()).policy).toEqual(opened.context.policy)
    await saveDesign(limited.contextId, 400)
    expect((await call('v2/design-usage', owner)).data).toEqual({ used: 2, limit: usage.limit })
  } finally {
    await api.stop()
    await db.end()
  }
}, 90000)
