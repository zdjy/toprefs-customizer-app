import { randomUUID } from 'node:crypto'
import { cp, lstat, mkdir, mkdtemp, readFile, readdir, rename, symlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { Pool } from 'pg'
import sharp from 'sharp'
import { expect, test, vi } from 'vitest'
import { emptyEditorDocument, newTextLayer, objectValue, parseEditingContext } from '@toprefs-customizer/design-core'
import { loadApiSettings } from '../../src/config/env'
import { reserveFreePort, startApi } from './support/api-process'

async function data(response: Response) {
  expect(response.status).toBe(200)
  expect(response.headers.get('cache-control')).toContain('no-store')
  return objectValue(objectValue(await response.json()).data)
}

test('同款作品按本人当前修订读取私有缩略图，失败仍可保存重开', async () => {
  const { database, catalogDir } = loadApiSettings()
  if (process.env.NODE_ENV !== 'test' || database.name !== 'customizer_test' || database.host !== '127.0.0.1' ||
      database.port !== Number(process.env.TEST_DB_PORT) || !catalogDir?.includes('catalog-test-')) throw Error('isolated test only')
  const thumbnails = path.join(catalogDir, 'thumbnails')
  const launch = async (options = '') => startApi({ API_PORT: String(await reserveFreePort()), ENABLE_MALL_MOCK: '1', NODE_OPTIONS: options })
  let api = await launch('--require=./apps/api/test/integration/support/thumbnail-sweep.cjs')
  const pool = new Pool({ ...database, database: database.name })
  function call(route: string, headers: Record<string, string>, body?: object, method = body ? 'POST' : 'GET') {
    return fetch(api.baseUrl + '/api/' + route, {
      method,
      headers: { origin: api.baseUrl, 'Content-Type': 'application/json', 'X-Mall-Action': 'same-origin', ...headers },
      body: body ? JSON.stringify(body) : undefined,
    })
  }
  async function login(name: string, previous: Record<string, string> = {}) {
    const response = await call('v1/session', previous, { identifier: name, password: name + '-test' })
    const { id } = await data(response)
    const cookie = response.headers.get('set-cookie')?.split(';')[0]
    if (!cookie || typeof id !== 'string') throw Error('模拟登录失败')
    return { cookie, 'X-Expected-Account': id }
  }
  try {
    const owner = await login('demo-a')
    async function save(color: string) {
      const opened = await data(await call('v2/editing-contexts', {}, { productId: '1', variantId: '1' }))
      const document = emptyEditorDocument(parseEditingContext(opened.context))
      const text = newTextLayer('sample')
      if (text.kind !== 'text') throw Error('缺少文字')
      text.color = color
      document.regions[0].layers.push(text)
      const body = { document, operationId: randomUUID(), expectedRevision: 0, contextId: opened.contextId }
      const saved = await data(await call('v2/designs', owner, body))
      expect(saved).toEqual({ designId: expect.any(String), revision: 1, operationId: body.operationId })
      const dir = path.join(thumbnails, String(saved.designId))
      return { route: 'v2/designs/' + saved.designId, body, dir, id: saved.designId }
    }
    async function preview(route: string, revision: number) {
      // Allow the same 30 s as the local flat renderer, polling only while work is pending.
      return vi.waitUntil(async () => {
        const response = await call(route + '/thumbnail?revision=' + revision, owner)
        expect(response.headers.get('cache-control')).toContain('no-store')
        if (response.status !== 202) return response
        expect(objectValue(await response.json()).data).toEqual({ status: 'pending' })
      }, { timeout: 30000 })
    }
    async function pixels(response: Response) {
      expect(response.status).toBe(200)
      expect(response.headers.get('content-type')).toContain('image/png')
      const image = sharp(Buffer.from(await response.arrayBuffer()))
      const { data: rgb, info } = await image.removeAlpha().raw().toBuffer({ resolveWithObject: true })
      expect(Math.max(info.width, info.height)).toBe(512)
      return rgb
    }
    const first = await save('#ff00ff')
    const firstPixels = await pixels(await preview(first.route, 1))
    const [original] = await readdir(first.dir)
    const originalPng = await readFile(path.join(first.dir, original))
    const second = await save('#00ff00')
    const secondPixels = await pixels(await preview(second.route, 1))
    const [secondOriginal] = await readdir(second.dir)
    expect(firstPixels.equals(secondPixels)).toBe(false)
    const list = await data(await call('v2/designs', owner))
    if (!Array.isArray(list.items)) throw Error('缺少设计列表')
    expect(list.items).toHaveLength(2)
    expect(Object.keys(objectValue(list.items[0])).sort()).toEqual(['designId', 'designName', 'listed', 'product', 'revision', 'updated', 'variantId'])
    const update = { ...first.body, document: second.body.document, expectedRevision: 1, operationId: randomUUID() }
    expect((await data(await call(first.route, owner, update, 'PUT'))).revision).toBe(2)
    expect((await preview(first.route, 1)).status).toBe(404)
    expect((await pixels(await preview(first.route, 2))).equals(secondPixels)).toBe(true)
    const third = { ...first.body, expectedRevision: 2, operationId: randomUUID() }
    const fourth = { ...update, expectedRevision: 3, operationId: randomUUID() }
    // Text-only saves never insert asset links. Only the renderer needs this read lock.
    const blocker = await pool.connect()
    let orphan: string
    const snapshot = path.join(catalogDir, 'interrupted-stage')
    try {
      await blocker.query('begin')
      await blocker.query('lock table design_asset_links in access exclusive mode')
      expect((await data(await call(first.route, owner, third, 'PUT'))).revision).toBe(3)
      await expect.poll(async () => (await pool.query(
        "select pid from pg_locks where relation = 'design_asset_links'::regclass and mode = 'AccessShareLock' and not granted",
      )).rowCount).toBe(1)
      expect((await call(first.route + '/thumbnail?revision=3', owner)).status).toBe(202)
      const stage = (await readdir(first.dir)).find(name => name.startsWith('render-'))
      if (!stage) throw Error('缺少运行中的缩略图暂存目录')
      orphan = path.join(first.dir, stage)
      await cp(orphan, snapshot, { recursive: true })
      expect((await data(await call(first.route, owner, fourth, 'PUT'))).revision).toBe(4)
      expect((await call(first.route + '/thumbnail?revision=4', owner)).status).toBe(202)
      const activeMarker = '.thumbnail-' + first.id + '-' + stage
      expect(await readdir(orphan)).toEqual([activeMarker])
      const control = path.join(second.dir, 'render-SWEEP1')
      await mkdir(control)
      await writeFile(path.join(control, '.thumbnail-' + second.id + '-render-SWEEP1'), '')
      await writeFile(path.join(control, 'input.json'), 'private')
      await writeFile(path.join(catalogDir, 'sweep-request'), '')
      await expect.poll(() => readdir(catalogDir), { timeout: 10000 }).toContain('sweep-complete')
      await expect(readdir(control)).rejects.toMatchObject({ code: 'ENOENT' })
      expect(await readdir(orphan)).toEqual([activeMarker])
      expect((await call(first.route + '/thumbnail?revision=4', owner)).status).toBe(202)
    } finally {
      await blocker.query('rollback')
      blocker.release()
    }
    expect((await data(await call(first.route, owner, third, 'PUT'))).revision).toBe(3)
    expect((await pixels(await preview(first.route, 4))).equals(secondPixels)).toBe(true)
    expect((await preview(first.route, 3)).status).toBe(404)
    const current = await pool.query('select id from design_revisions where design=$1 and revision=4', [first.id])
    const published = current.rows[0].id + '.png'
    expect(await readdir(first.dir)).toEqual([published])
    expect((await pool.query('select id from effect_jobs')).rows).toHaveLength(0)
    const products = path.join(catalogDir, 'products')
    await rename(products, products + '-offline')
    try {
      const failed = await save('#ff00ff')
      expect((await preview(failed.route, 1)).status).toBe(404)
      expect(await readdir(failed.dir)).toEqual([])
      expect(await data(await call(failed.route, owner))).toMatchObject({ revision: 1, document: failed.body.document })
      const failedUpdate = { ...second.body, expectedRevision: 1, operationId: randomUUID() }
      expect((await data(await call(second.route, owner, failedUpdate, 'PUT'))).revision).toBe(2)
      expect((await preview(second.route, 2)).status).toBe(404)
      expect((await preview(second.route, 1)).status).toBe(404)
      expect(await data(await call(second.route, owner))).toMatchObject({ revision: 2 })
    } finally {
      await rename(products + '-offline', products)
    }
    const retry = (target: string, revision: number, account = owner) =>
      call(target + '/thumbnail?revision=' + revision, account, undefined, 'POST')
    expect((await retry(second.route, 1)).status).toBe(404)
    const beforeRetry = await data(await call(second.route, owner))
    const retryBlocker = await pool.connect()
    try {
      await retryBlocker.query('begin')
      await retryBlocker.query('lock table design_asset_links in access exclusive mode')
      const accepted = await retry(second.route, 2)
      expect(accepted.status).toBe(202)
      expect(accepted.headers.get('cache-control')).toContain('no-store')
      expect(objectValue(await accepted.json()).data).toEqual({ status: 'pending' })
      await expect.poll(async () => (await pool.query(
        "select pid from pg_locks where relation = 'design_asset_links'::regclass and mode = 'AccessShareLock' and not granted",
      )).rowCount).toBe(1)
      expect((await retry(second.route, 2)).status).toBe(202)
      expect((await retry(second.route, 1)).status).toBe(404)
      await retryBlocker.query('rollback')
      const regenerated = await preview(second.route, 2)
      expect((await pixels(await regenerated)).equals(secondPixels)).toBe(true)
      expect(await data(await call(second.route, owner))).toEqual(beforeRetry)
      expect((await pool.query('select id from effect_jobs')).rows).toHaveLength(0)
    } finally {
      await retryBlocker.query('rollback')
      retryBlocker.release()
    }
    const route = first.route + '/thumbnail?revision=4'
    expect((await call(route + '&revision=4', owner)).status).toBe(400)
    expect((await call(first.route + '/thumbnail?revision=2147483648', owner)).status).toBe(400)
    expect((await call(route + '&extra=1', owner)).status).toBe(400)
    const other = await login('demo-b', owner)
    expect((await retry(second.route, 2, other)).status).toBe(404)
    const denied = await call(route, other)
    expect(denied.status).toBe(404)
    expect(denied.headers.get('cache-control')).toContain('no-store')
    expect((await call(route, owner)).status).toBe(401)
    expect((await call(route, { ...other, 'X-Expected-Account': owner['X-Expected-Account'] })).status).toBe(403)

    // Reproduce the on-disk state after interruption between staging and publication.
    await api.stop()
    await rename(snapshot, orphan)
    await writeFile(path.join(orphan, 'input.json'), JSON.stringify(fourth.document))
    await writeFile(path.join(orphan, 'asset-' + randomUUID()), 'synthetic')
    const unrelated = path.join(first.dir, 'render-backup')
    await mkdir(unrelated)
    await writeFile(path.join(unrelated, 'keep.png'), 'keep')
    const mixed = path.join(first.dir, 'render-MIXED1')
    const marker = '.thumbnail-' + first.id + '-render-MIXED1'
    await mkdir(mixed)
    await writeFile(path.join(mixed, marker), '')
    await writeFile(path.join(mixed, 'input.json'), 'private')
    await writeFile(path.join(mixed, 'keep.png'), 'keep')
    const inputOnly = path.join(second.dir, 'render-backup')
    await mkdir(inputOnly)
    await writeFile(path.join(inputOnly, 'input.json'), 'keep')
    const empty = path.join(first.dir, 'render-EMPTY1')
    await mkdir(empty)
    // A crash after publication can leave an old revision alongside the current PNG.
    await writeFile(path.join(first.dir, original), originalPng)
    await writeFile(path.join(first.dir, secondOriginal), 'unrelated')
    const outside = await mkdtemp(path.join(catalogDir, 'render-'))
    const link = path.join(first.dir, 'render-ABC123')
    await symlink(outside, link, 'junction')
    const linkMarker = '.thumbnail-' + first.id + '-render-ABC123'
    await writeFile(path.join(outside, linkMarker), '')
    await writeFile(path.join(outside, 'input.json'), 'private target')
    const before = await readFile(path.join(first.dir, published))
    api = await launch()
    expect(api.output.join('')).toContain('thumbnail_cleanup_unrecognized_file')
    await expect(readdir(orphan)).rejects.toMatchObject({ code: 'ENOENT' })
    expect(await readFile(path.join(first.dir, published))).toEqual(before)
    expect(await readdir(unrelated)).toEqual(['keep.png'])
    expect((await readdir(mixed)).sort()).toEqual([marker, 'input.json', 'keep.png'])
    expect(await readFile(path.join(mixed, marker), 'utf8')).toBe('')
    expect(await readFile(path.join(mixed, 'input.json'), 'utf8')).toBe('private')
    expect(await readFile(path.join(mixed, 'keep.png'), 'utf8')).toBe('keep')
    expect(await readFile(path.join(link, linkMarker), 'utf8')).toBe('')
    expect(await readFile(path.join(link, 'input.json'), 'utf8')).toBe('private target')
    expect((await lstat(link)).isSymbolicLink()).toBe(true)
    expect(await readdir(outside)).toEqual([linkMarker, 'input.json'])
    const firstFiles = await readdir(first.dir)
    const secondFiles = await readdir(second.dir)
    expect.soft(firstFiles, 'empty directory').toContain(path.basename(empty))
    expect.soft(secondFiles, 'input-only directory').toContain(path.basename(inputOnly))
    expect.soft(firstFiles, 'interrupted publication').not.toContain(original)
    expect.soft(secondFiles, 'failed update').not.toContain(secondOriginal)
    expect(await readFile(path.join(first.dir, secondOriginal), 'utf8')).toBe('unrelated')
    expect(await readFile(path.join(inputOnly, 'input.json'), 'utf8')).toBe('keep')
  } finally {
    await pool.end()
    await api.stop()
  }
}, 90000)
