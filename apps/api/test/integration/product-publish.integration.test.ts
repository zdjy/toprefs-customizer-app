import { promisify } from 'node:util'
import { execFile, spawnSync } from 'node:child_process'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import sharp from 'sharp'
import type { ProductDraft, PublicationCheck } from '@toprefs-customizer/contracts'
import { storedEntries } from '../../src/effects/verify-package'
import { createHash, randomUUID } from 'node:crypto'
import { Pool } from 'pg'
import { expect, test } from 'vitest'
import { emptyEditorDocument, objectValue, parseEditingContext } from '@toprefs-customizer/design-core'
import { practiceInput } from '../../src/local-mall/practice-input'
import { loadApiSettings } from '../../src/config/env'
import { reserveFreePort, startApi } from './support/api-process'

test('本机发布检查、客户编号和规格映射', async () => {
  const open = async () => startApi({ API_PORT: String(await reserveFreePort()) })
  let api = await open()
  const { database } = loadApiSettings()
  const db = new Pool({ ...database, database: database.name })
  const base = 'v1/admin/products'
  let owner: Record<string, string> = {}
  async function call(route: string, body?: object, status = 200, headers = owner) {
    const response = await fetch(api.baseUrl + '/api/' + route, {
      method: route.endsWith('/draft') || (body && route.startsWith('v2/designs/')) ? 'PUT' : body ? 'POST' : 'GET', body: body && JSON.stringify(body),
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
    let customer = await login('demo-b')
    const initial = (await call(base)).data
    const usage = (await call('v2/design-usage')).data
    const draft = { ...initial.template as ProductDraft, name: '双面练习板', specifications: ['标准', '加大'] }
    for (const invalid of [{ ...draft, name: '跨行\n商品' }, { ...draft, specifications: ['跨行\n规格'] }]) {
      const legacy = (await call(base, { draft: invalid, expectedRevision: 0, operationId: randomUUID() })).data
      await call(base + '/' + legacy.id + '/checks', { revision: 1, digest: legacy.digest, operationId: randomUUID() }, 400)
    }
    const first = (await call(base, { draft, expectedRevision: 0, operationId: randomUUID() })).data
    const product = base + '/' + first.id
    const checks = product + '/checks'
    const input = { revision: 1, digest: first.digest, operationId: randomUUID() }
    await call(checks, input, 403, customer)
    await call(checks, input, 403, { ...owner, 'X-Admin-Version': '9' })
    const cwd = path.resolve(__dirname, '../../../..')
    const importArgs = ['tools/import-catalog.cjs', '--test', '--product-template=6']
    const [left, right] = await Promise.all([call(checks, input), call(checks, input),
      promisify(execFile)(process.execPath, importArgs, { cwd })])
    expect(left.data.checkId).toBe(right.data.checkId)
    const number = left.data.productId
    expect(number).toMatch(/^[1-9][0-9]{0,15}$/)
    expect((await db.query('select id from products where external=$1', [number])).rowCount).toBe(1)
    expect((await call('v2/products?q=' + number)).data.items).toEqual([])
    expect((await call('v1/products?q=' + number)).data.items).toEqual([])
    await call('v2/products/' + number, undefined, 404)
    await call(checks + '/' + left.data.checkId, undefined, 403, customer)
    const changed = { ...draft, specifications: ['加大', '中号'] }
    const second = (await call(product + '/draft', { draft: changed, expectedRevision: 1, operationId: randomUUID() })).data
    await call(checks, input, 409)
    expect((await call(checks + '/' + left.data.checkId)).data.status).toBe('expired')
    const runCheck = async (revision: number, digest: unknown) => {
      const data = (await call(checks, { revision, digest, operationId: randomUUID() })).data
      expect(data.status, String(data.reason ?? '')).toBe('ready')
      return data
    }
    const stale = await runCheck(2, second.digest)
    const third = (await call(product + '/draft', { draft: changed, expectedRevision: 2, operationId: randomUUID() })).data
    expect(third.digest).toBe(second.digest)
    expect((await call(checks + '/' + stale.checkId)).data.status).toBe('expired')
    const check = await runCheck(3, third.digest)
    expect(check.productId).toBe(number)
    expect(check.variants).toEqual([{ id: '2', label: '加大' }, { id: '3', label: '中号' }])
    expect((await call('v2/design-usage')).data).toEqual(usage)
    const publishInput = { operationId: randomUUID(), checkId: check.checkId, revision: 3, digest: check.digest,
      expectedVersion: null, confirmed: true, listOnFirstPublish: true }
    const release = product + '/publish'
    const status = checks + '/' + check.checkId
    const operation = 'v1/admin/operations/' + publishInput.operationId + '?action=publish'
    const root = path.join(process.env.PRODUCT_STORAGE_DIR!, 'publication-checks')
    const dir = path.join(root, String(check.checkId))
    const file = path.join(dir, 'production.zip')
    const archive = await readFile(file)
    const entries = storedEntries(archive)
    expect(entries.get('manifest.json')?.toString()).toContain('练习，禁止投产')
    expect((await sharp(entries.get('regions/face-0-0.png')).metadata()).width).toBe(Math.ceil(100 / 25.4 * 300))
    expect(check.files).toContainEqual({ key: 'production', name: '完整制版.zip', digest: createHash('sha256').update(archive).digest('hex') })
    const photo = (await db.query('select photos from publication_checks where id=$1', [check.checkId])).rows[0].photos[0]
    const photoUrl = () => fetch(api.baseUrl + '/api/v1/product-images/' + photo)
    expect((await photoUrl()).status).toBe(404)
    const listedCheck = (await call(status)).data
    expect(listedCheck).toEqual(check)
    expect(Object.keys(check).sort()).toEqual(['revision', 'digest', 'checkId', 'checkedAt', 'expectedVersion', 'productId',
      'listed', 'variants', 'status', 'items', 'files', 'risks'].sort())
    expect(check.items).toEqual(Array.from({ length: 4 }, () => ({ label: expect.any(String), status: 'passed' })))
    expect(check.risks).toEqual(Array.from({ length: 2 }, () => ({ face: expect.any(String), region: expect.any(String),
      layer: 2, ppi: expect.any(Number), level: 'low' })))
    const files = check.files as PublicationCheck['files']
    expect(files.map(item => item.key)).toEqual(['face-0', 'face-1', 'overview', 'production'])
    for (const item of files) {
      expect(Object.keys(item).sort()).toEqual(['digest', 'key', 'name'])
      const response = await fetch(api.baseUrl + '/api/' + status + '/files/' + item.key, {
        method: 'POST', headers: { ...owner, origin: api.baseUrl, 'Content-Type': 'application/json', 'X-Mall-Action': 'same-origin' },
        body: JSON.stringify({ confirmed: item.key === 'production' }),
      })
      expect(response.status).toBe(200)
      expect(response.headers.get('cache-control')).toContain('no-store')
      expect(response.headers.get('content-type')).toBe(item.key === 'production' ? 'application/zip' : 'image/png')
      expect(createHash('sha256').update(Buffer.from(await response.arrayBuffer())).digest('hex')).toBe(item.digest)
    }
    const zip = status + '/files/production'
    await call(zip, { confirmed: false }, 400)
    await call(zip, { confirmed: true }, 403, customer)
    await call(release, { ...publishInput, confirmed: false }, 400)
    await call(release, { ...publishInput, listOnFirstPublish: false }, 400)
    await call(release, { ...publishInput, checkId: randomUUID() }, 404)
    await call(release, { ...publishInput, checkId: stale.checkId, revision: 2 }, 400)
    await call(release, publishInput, 403, { ...owner, 'X-Admin-Version': '2' })
    await rename(file, file + '.missing')
    await call(release, publishInput, 400)
    await rename(file + '.missing', file)
    await writeFile(file, 'damaged')
    await call(release, publishInput, 400)
    await writeFile(file, archive)
    const generator = (await db.query('select generator from publication_checks where id=$1', [check.checkId])).rows[0].generator
    await db.query('update publication_checks set generator=$2 where id=$1', [check.checkId, 'other'])
    await call(release, publishInput, 400)
    await db.query('update publication_checks set generator=$2 where id=$1', [check.checkId, generator])
    await db.query("CREATE FUNCTION reject_publish() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN RAISE EXCEPTION ''test rollback''; END'")
    await db.query('CREATE CONSTRAINT TRIGGER reject_publish AFTER INSERT ON product_releases DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION reject_publish()')
    await call(release, publishInput, 500)
    await db.query('DROP TRIGGER reject_publish ON product_releases')
    expect((await call(operation)).data).toEqual({ operationId: publishInput.operationId, status: 'uncommitted' })
    expect((await call(product)).data.publishedVersion).toBeNull()
    await call('v2/products/' + number, undefined, 404)
    expect((await db.query('select id from product_versions where id=$1', [check.checkId])).rowCount).toBe(0)
    const [a, b] = await Promise.all([call(release, publishInput), call(release, publishInput)])
    const published = a.data
    expect(Object.keys(published).sort()).toEqual(['listed', 'operationId', 'revision', 'status', 'version'])
    expect(b.data).toEqual(published)
    expect((await photoUrl()).status).toBe(200)
    await call(release, { ...publishInput, operationId: randomUUID() }, 409)
    await call(release, { ...publishInput, digest: '0'.repeat(64) }, 409)
    const grant = 'v1/admin/administrators'
    await call(grant, { account: 102, action: 'grant', expectedVersion: 0, operationId: randomUUID() })
    await call(status, undefined, 404, customer)
    expect((await call(operation, undefined, 200, customer)).data.status).toBe('uncommitted')
    const other = (await call(base, { draft, expectedRevision: 0, operationId: randomUUID() }, 200, customer)).data
    const otherProduct = base + '/' + other.id
    const otherCheck = (await call(otherProduct + '/checks', { revision: 1, digest: other.digest, operationId: randomUUID() }, 200, customer)).data
    expect(otherCheck.productId).not.toBe(number)
    await call(grant, { account: 102, action: 'revoke', expectedVersion: 1, operationId: randomUUID() })
    await call(otherProduct + '/publish', { ...publishInput, revision: 1, operationId: randomUUID(), digest: other.digest,
      checkId: otherCheck.checkId }, 403, customer)
    await call(otherProduct + '/checks/' + otherCheck.checkId, undefined, 403, customer)
    expect(published).toMatchObject({ operationId: publishInput.operationId, status: 'succeeded', listed: true, revision: 3 })
    expect((await call(product + '/publish', publishInput)).data).toEqual(published)
    const catalog = (await call('v2/products?q=' + number, undefined, 200, customer)).data as { items: Array<{ id: string; name: string; designable: boolean }> }
    expect(catalog.items).toHaveLength(1)
    expect(catalog.items[0]).toMatchObject({ id: number, name: '双面练习板', designable: true })
    const context = (await call('v2/editing-contexts', { productId: number, variantId: '2' }, 200, customer)).data
    expect((context as { product: { id: string }; variantId: string }).product.id).toBe(number)
    expect((context as { product: { id: string }; variantId: string }).variantId).toBe('2')
    const alreadyOpen = (await call('v2/editing-contexts', { productId: number, variantId: '2' }, 200, customer)).data
    expect(alreadyOpen.contextId).not.toBe(context.contextId)
    const saved = (await call('v2/designs', { contextId: context.contextId, operationId: randomUUID(), expectedRevision: 0,
      document: emptyEditorDocument(parseEditingContext(context.context)) }, 200, customer)).data as { designId: string; revision: number }
    expect(saved.revision).toBe(1)
    const reopened = (await call('v2/designs/' + saved.designId, undefined, 200, customer)).data as { revision: number; product: { id: string } }
    expect(reopened).toMatchObject({ revision: 1, product: { id: number } })
    const image = await sharp({ create: { width: 40, height: 40, channels: 3, background: 'green' } }).png().toBuffer()
    const uploaded = await fetch(api.baseUrl + '/api/' + product + '/assets?purpose=template', {
      method: 'POST', headers: { ...owner, origin: api.baseUrl, 'X-Mall-Action': 'same-origin', 'Content-Type': 'application/octet-stream' },
      body: new Uint8Array(image),
    })
    expect(uploaded.status).toBe(200)
    const asset = objectValue(await uploaded.json()).data as { id: string; digest: string; purpose: 'template' }
    const corrected = structuredClone(changed)
    corrected.assets = [{ ...asset, target: 'front' }]
    corrected.specifications = ['小号']
    const region = corrected.faces[0].regions[0]
    region.widthMm = 120
    for (const point of region.polygon) if (point.x === 100) point.x = 120
    const next = (await call(product + '/draft', { draft: corrected, expectedRevision: 3, operationId: randomUUID() })).data
    expect(next.publishedRevision).toBe(3)
    expect((await call(product + '?revision=' + next.publishedRevision)).data.draft).toEqual(changed)
    const update = await runCheck(4, next.digest)
    const request = { ...publishInput, checkId: update.checkId, digest: next.digest, revision: 4, operationId: randomUUID(),
      expectedVersion: published.version, listOnFirstPublish: false }
    await call(release, { ...request, expectedVersion: randomUUID() }, 409)
    expect((await call(product)).data.publishedVersion).toBe(published.version)
    await call('v1/admin/editing-policies', { account: 102, expectedVersion: 0, policy: { maxLayersPerRegion: 5, maxCharactersPerLayer: 50 } })
    const candidates = [request, { ...request, operationId: randomUUID() }]
    const race = await Promise.all(candidates.map(body => fetch(api.baseUrl + '/api/' + release, { method: 'POST',
      headers: { ...owner, origin: api.baseUrl, 'X-Mall-Action': 'same-origin', 'Content-Type': 'application/json' },
      body: JSON.stringify(body) })))
    expect(race.map(response => response.status).sort()).toEqual([200, 409])
    const winner = race.findIndex(response => response.ok)
    const newer = objectValue(objectValue(await race[winner].json()).data)
    expect(newer.operationId).toBe(candidates[winner].operationId)
    expect((await call(product)).data.publishedVersion).toBe(newer.version)
    expect(newer.listed).toBe(true)
    const previous = parseEditingContext(context.context)
    const fresh = (await call('v2/editing-contexts', { productId: number, variantId: '4' }, 200, customer)).data
    const modern = parseEditingContext(fresh.context)
    expect(modern.product.id).toBe(newer.version)
    expect(modern.policy.maxLayersPerRegion).toBe(5)
    expect(modern.product.faces[0].regions[0].widthMm).toBe(120)
    expect(objectValue(fresh.product).image).not.toBe(photo)
    expect(previous.product.id).toBe(published.version)
    expect(previous.product.faces[0].regions[0].widthMm).toBe(100)
    expect(previous.policy.maxLayersPerRegion).toBe(20)
    await call('v2/editing-contexts', { productId: number, variantId: '2' }, 400, customer)
    const save = async (binding: Record<string, unknown>) => (await call('v2/designs', { contextId: binding.contextId,
      operationId: randomUUID(), expectedRevision: 0, document: emptyEditorDocument(parseEditingContext(binding.context)) }, 200, customer)).data
    const late = await save(alreadyOpen)
    const latest = await save(fresh)
    const reopen = async (id: unknown, code = 200) => (await call('v2/designs/' + id, undefined, code, customer)).data
    expect((await reopen(late.designId)).context).toEqual(previous)
    expect((await reopen(latest.designId)).context).toEqual(modern)
    const oldFile = path.join(dir, photo)
    const original = await readFile(oldFile)
    await writeFile(oldFile, 'damaged')
    await reopen(saved.designId, 503)
    const originalSave = { contextId: context.contextId, operationId: randomUUID(), expectedRevision: 1,
      document: emptyEditorDocument(previous) }
    const updateDesign = 'v2/designs/' + saved.designId
    await call(updateDesign, originalSave, 503, customer)
    await writeFile(oldFile, original)
    expect((await call(updateDesign, originalSave, 200, customer)).data.revision).toBe(2)
    expect((await reopen(saved.designId)).context).toEqual(previous)
    const print = async (id: unknown, widthMm: number, version: unknown, revision = 1) => {
      const route = 'v1/designs/' + id + '/export-checks'
      const input = { purpose: 'production', revision }
      const printCheck = (await call(route, input, 200, customer)).data
      const job = (await call('v1/exports', { ...input, designId: id, checkId: printCheck.checkId,
        operationId: randomUUID(), confirmed: true }, 200, customer)).data
      const url = 'v1/exports/' + job.jobId
      let result = job
      for (let i = 0; i < 160 && ['queued', 'running'].includes(String(result.status)); i++) {
        await delay(250)
        result = (await call(url, undefined, 200, customer)).data
      }
      expect(result.status).toBe('succeeded')
      const download = (await call(route, { ...input, jobId: job.jobId }, 200, customer)).data
      const response = await fetch(api.baseUrl + '/api/' + url + '/download', { method: 'POST',
        headers: { ...customer, origin: api.baseUrl, 'Content-Type': 'application/json', 'X-Mall-Action': 'same-origin' },
        body: JSON.stringify({ key: 'production', confirmed: true, checkId: download.checkId }) })
      expect(response.status).toBe(200)
      const files = storedEntries(Buffer.from(await response.arrayBuffer()))
      expect(JSON.parse(files.get('manifest.json')!.toString()).template).toBe(version)
      expect((await sharp(files.get('regions/face-0-0.png')).metadata()).width).toBe(Math.ceil(widthMm / 25.4 * 300))
    }
    await print(saved.designId, 100, published.version, 2)
    await print(latest.designId, 120, newer.version)
    await db.query('update products set listed=false where id=$1', [first.id])
    const last = (await call(product + '/draft', { draft: corrected, expectedRevision: 4, operationId: randomUUID() })).data
    const hidden = await runCheck(5, last.digest)
    const hiddenRelease = (await call(release, { ...request, operationId: randomUUID(), revision: 5, digest: last.digest,
      expectedVersion: newer.version, checkId: hidden.checkId })).data
    expect(hiddenRelease.listed).toBe(false)
    await call('v2/products/' + number, undefined, 410, customer)
    const interrupted = randomUUID()
    await db.query(`insert into publication_checks (id, operation, product, actor, "authorization", generator, photos, result)
      select $1, $2, product, actor, "authorization", generator, '[]', jsonb_set(result, '{status}', to_jsonb('checking'::text))
      from publication_checks where id=$3`, [interrupted, randomUUID(), hidden.checkId])
    const foreign = randomUUID()
    await db.query(`insert into publication_checks (id, operation, product, actor, "authorization", generator, photos, result)
      select $1, $2, product, actor, "authorization", generator, photos, result from publication_checks where id=$3`,
      [foreign, randomUUID(), interrupted])
    for (const id of [interrupted, foreign]) {
      await mkdir(path.join(root, id, 'worker'), { recursive: true })
      await writeFile(path.join(root, id, '.publication-' + id), '')
    }
    const unknownFile = path.join(root, foreign, 'worker', 'other-file')
    await writeFile(unknownFile, 'untouched')
    await writeFile(path.join(root, interrupted, 'worker', 'input.json'), '{}')
    const oldRecord = randomUUID()
    await db.query("insert into practice_audit (actor, target, action, outcome, correlation, created_at) values (101, 'product', 'publish', 'failed', $1, now() - interval '180 days')", [oldRecord])
    const audit = (await call('v1/admin/operation-records')).data.items as { correlation: string; outcome: string }[]
    expect(audit.some(entry => entry.correlation === oldRecord)).toBe(false)
    expect(audit).toContainEqual(expect.objectContaining({ action: 'publish', outcome: 'denied', target: first.id,
      correlation: publishInput.operationId, reason: 'http_403' }))
    expect(audit).toContainEqual(expect.objectContaining({ action: 'publish', reason: 'http_409', outcome: 'failed' }))
    expect(audit.filter(entry => entry.correlation === publishInput.operationId && entry.outcome === 'succeeded')).toHaveLength(1)
    expect(api.output.join('')).not.toMatch(/双面练习板|mall_practice=|publication-checks|draft-assets|insert into product_releases/i)
    await api.stop()
    const refresh = () => spawnSync(process.execPath, importArgs, { cwd }).status
    expect(refresh()).toBe(0)
    await db.query("update products set external='1' where id=$1", [first.id])
    expect(refresh()).toBe(1)
    await db.query('update products set external=$2 where id=$1', [first.id, number])
    api = await open()
    owner = await login('demo-a')
    customer = await login('demo-b')
    expect((await call(operation)).data).toEqual(published)
    expect((await call(release, publishInput)).data).toEqual(published)
    expect((await call(product)).data.publishedVersion).toBe(hiddenRelease.version)
    expect((await db.query('select version from product_releases where actor=101')).rowCount).toBe(3)
    expect((await db.query('select result from publication_checks where id=$1', [interrupted])).rows[0].result.status).toBe('failed')
    await expect(readFile(path.join(root, interrupted, 'worker', 'input.json'))).rejects.toMatchObject({ code: 'ENOENT' })
    expect((await reopen(saved.designId)).context).toEqual(previous)
    expect(await readFile(oldFile)).toEqual(original)
    expect(await readFile(unknownFile, 'utf8')).toBe('untouched')
  } finally {
    await api.stop()
    await db.end()
  }
}, 240000)
