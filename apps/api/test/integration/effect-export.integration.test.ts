import { randomUUID } from 'node:crypto'
import { access, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { Pool } from 'pg'
import { loadApiSettings } from '../../src/config/env'
import { setTimeout as delay } from 'node:timers/promises'
import sharp from 'sharp'
import { expect, test } from 'vitest'
import { emptyEditorDocument, newTextLayer, objectValue, parseEditingContext } from '@toprefs-customizer/design-core'
import { reserveFreePort, startApi } from './support/api-process'

async function data(response: Response) {
  expect(response.status).toBe(200)
  expect(response.headers.get('cache-control')).toContain('no-store')
  return objectValue(objectValue(await response.json()).data)
}

test('按保存修订下载整套效果图并核实图层与归属', async () => {
  const launch = async () => startApi({ API_PORT: String(await reserveFreePort()), ENABLE_MALL_MOCK: '1' })
  let api = await launch()
  let base = api.baseUrl + '/api/'
  function call(route: string, who: Record<string, string>, body?: object, method = body ? 'POST' : 'GET') {
    return fetch(base + route, { method, headers: { origin: api.baseUrl, 'Content-Type': 'application/json',
      'X-Mall-Action': 'same-origin', ...who }, body: body ? JSON.stringify(body) : undefined })
  }
  async function login(name: string) {
    const res = await call('v1/session', {}, { identifier: name, password: name + '-test' })
    const { id } = await data(res)
    const cookie = res.headers.get('set-cookie')?.split(';')[0]
    if (!cookie || typeof id !== 'string') throw Error('模拟登录失败')
    return { cookie, 'X-Expected-Account': id }
  }
  try {
    const owner = await login('demo-a')
    const opened = await data(await call('v2/editing-contexts', {}, { productId: '1', variantId: '1' }))
    const document = emptyEditorDocument(parseEditingContext(opened.context))
    const text = newTextLayer('sample')
    if (text.kind !== 'text') throw Error('缺少文字')
    text.color = '#ff00ff'
    text.text = '鼎裁 ABC\n2026'
    text.curveDeg = -90
    text.slantDeg = -12
    text.letterSpacingPct = 5
    text.paragraphSpacingPct = 20
    document.regions[0].layers.push(text)
    const assetId = randomUUID()
    const png = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#00ff00' } }).png().toBuffer()
    await data(await fetch(base + 'v1/design-assets/' + assetId, { method: 'POST', body: new Uint8Array(png),
      headers: { ...owner, origin: api.baseUrl, 'X-Mall-Action': 'same-origin', 'Content-Type': 'application/octet-stream' } }))
    document.regions[1].layers.push({ kind: 'image', id: 'logo', assetId, xMm: 5, yMm: 5, widthMm: 10, heightMm: 10,
      rotationDeg: 0, flipX: false, flipY: false, opacity: 1 })
    const first = { document, operationId: randomUUID(), expectedRevision: 0, contextId: opened.contextId }
    const { designId } = await data(await call('v2/designs', owner, first))
    const input = { designId, purpose: 'effect', operationId: randomUUID(), revision: 1 }
    const create = () => call('v1/exports', owner, input).then(data)
    const job = await create()
    expect(job).toMatchObject({ revision: 1, jobId: expect.any(String) })
    expect((await create()).jobId).toBe(job.jobId)
    const route = 'v1/exports/' + job.jobId
    const other = await login('demo-b')
    expect((await call(route, other)).status).toBe(404)
    const update = { ...first, expectedRevision: 1, operationId: randomUUID(), document: emptyEditorDocument(parseEditingContext(opened.context)) }
    await data(await call('v2/designs/' + designId, owner, update, 'PUT'))
    let state = job
    for (let i = 0; i < 160 && ['queued','running'].includes(String(state.status)); i++) {
      expect(state.files).toEqual([])
      await delay(250)
      state = await data(await call(route, owner))
    }
    expect(state.status).toBe('succeeded')
    expect(state.revision).toBe(1)
    if (!Array.isArray(state.files)) throw Error('无文件清单')
    expect(state.files.map(file => file.name)).toEqual(['正面','背面','多面总览'])
    for (const file of state.files) {
      const get = (who: Record<string,string>) => call(route + '/download', who, { key: file.key })
      expect((await get(other)).status).toBe(404)
      const result = await get(owner)
      expect(result.status).toBe(200)
      expect(result.headers.get('cache-control')).toContain('no-store')
      expect(result.headers.get('content-type')).toContain('image/png')
      const image = sharp(Buffer.from(await result.arrayBuffer()))
      const meta = await image.metadata()
      expect(meta).toMatchObject({ format: 'png', width: file.width, height: file.height, space: 'srgb', hasProfile: true })
      expect(Math.max(file.width, file.height)).toBe(file.name === '多面总览' ? 4096 : 2048)
      const pixels = await image.removeAlpha().raw().toBuffer()
      expect(pixels.includes(Buffer.from([255,0,255,255,0,255]))).toBe(file.name !== '背面')
      expect(pixels.includes(Buffer.from([0,255,0,0,255,0]))).toBe(file.name !== '背面')
    }
    const { database, catalogDir } = loadApiSettings()
    if (process.env.NODE_ENV !== 'test' || database.name !== 'customizer_test' || database.host !== '127.0.0.1' ||
        database.port !== Number(process.env.TEST_DB_PORT) || !catalogDir?.includes('catalog-test-')) throw Error('isolated test only')
    const pool = new Pool({ ...database, database: database.name })
    async function complete(id: unknown, who: Record<string, string>) {
      for (let i = 0; i < 160; i++) {
        const current = await data(await call('v1/exports/' + id, who))
        if (current.status !== 'queued' && current.status !== 'running') return current
        await delay(250)
      }
      throw Error('生成超时')
    }
    try {
      // A separate identity source with the same numeric subject must not share ownership.
      const changeSource = async (source: string) => {
        await pool.query('update designs set owner=$1 where id=$2', [source, designId])
        await pool.query('update design_revisions set owner=$1 where design=$2', [source, designId])
        await pool.query('update effect_jobs set owner=$1 where id=$2', [source, job.jobId])
      }
      try {
        await changeSource('tmart:101')
        expect((await call('v2/designs/' + designId, owner)).status).toBe(404)
        expect((await call(route + '/download', owner, { key: 'face-0' })).status).toBe(404)
        const edit = { ...update, operationId: randomUUID(), expectedRevision: 2 }
        expect([404,409]).toContain((await call('v2/designs/' + designId, owner, edit, 'PUT')).status)
        const current = await pool.query('select revision from designs where id=$1', [designId])
        expect(current.rows[0].revision).toBe(2)
      } finally { await changeSource('mock:a') }
      const directory = path.join(catalogDir, 'effects', String(job.jobId))
      await writeFile(path.join(directory, 'face-1.png'), 'corrupt', { flag: 'r+' })
      const pull = (id: unknown, who: Record<string, string>, confirmed = false) =>
        call(`v1/exports/${id}/download`, who, { key: 'face-0', confirmed })
      expect((await pull(job.jobId, owner)).status).toBe(503)
      expect(await data(await call(route, owner))).toMatchObject({ status: 'failed', files: [] })
      await expect(access(directory)).rejects.toMatchObject({ code: 'ENOENT' })
      expect((await call('v1/exports', owner, { ...input, operationId: randomUUID() })).status).toBe(409)
      const openedProduct = await data(await call('v2/editing-contexts', {}, { productId: '6', variantId: null }))
      const original = emptyEditorDocument(parseEditingContext(openedProduct.context))
      original.regions[0].layers.push(text)
      const saved = await data(await call('v2/designs', owner, { document: original, contextId: openedProduct.contextId, expectedRevision: 0, operationId: randomUUID() }))
      const replacement = await pool.query(`with next_version as (
        insert into product_versions(product, digest, item, templates)
        select v.product, repeat('e',64), jsonb_set(v.item, '{image}', '""'), '{}'::jsonb from product_versions v
        join products p on p.id=v.product where p.external='6' and p.source='tmart-local' returning id, product)
        update product_publications p set version=n.id from next_version n where n.product=p.product`)
      expect(replacement.rowCount).toBe(1)
      const request = { ...input, operationId: randomUUID(), designId: saved.designId }
      const productJob = await data(await call('v1/exports', owner, request))
      expect(await complete(productJob.jobId, owner)).toMatchObject({ status: 'succeeded', revision: 1 })
      expect((await pull(productJob.jobId, owner)).status).toBe(200)
      await pool.query(`update products set listed=false where external='6' and source='tmart-local'`)
      expect((await pull(productJob.jobId, owner)).status).toBe(400)
      const front = await pull(productJob.jobId, owner, true)
      expect(front.status).toBe(200)
      const pixels = await sharp(Buffer.from(await front.arrayBuffer())).removeAlpha().raw().toBuffer()
      expect(pixels.includes(Buffer.from([255,0,255,255,0,255]))).toBe(true)
      await pool.query(`update effect_jobs set expires=now()-interval '1 second' where id=$1`, [productJob.jobId])
      expect((await pull(productJob.jobId, owner)).status).toBe(404)
      expect((await call('v1/exports/' + productJob.jobId, owner)).status).toBe(404)
      const restart = await data(await call('v1/exports', owner, { ...request, operationId: randomUUID() }))
      expect(['running', 'queued']).toContain(restart.status)
      await api.stop()
      api = await launch()
      base = api.baseUrl + '/api/'
      const fresh = await login('demo-a')
      expect(await data(await call('v1/exports/' + restart.jobId, fresh))).toMatchObject({ status: 'failed', files: [] })
      expect((await pull(restart.jobId, fresh)).status).toBe(409)
      const regenerated = await data(await call('v1/exports', fresh, { ...request, operationId: randomUUID() }))
      expect(await complete(regenerated.jobId, fresh)).toMatchObject({ status: 'succeeded', revision: 1 })
      expect((await pull(regenerated.jobId, fresh)).status).toBe(400)
      expect((await pull(regenerated.jobId, fresh, true)).status).toBe(200)
      expect((await data(await call('v2/designs/' + saved.designId, fresh))).revision).toBe(1)
      await data(await call('v1/session', fresh, undefined, 'DELETE'))
      expect((await pull(regenerated.jobId, fresh)).status).toBe(401)
    } finally { await pool.end() }
  } finally { await api.stop() }
}, 90000)
