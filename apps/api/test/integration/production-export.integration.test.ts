import { setTimeout as delay } from 'node:timers/promises'
import { access, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { loadApiSettings } from '../../src/config/env'
import { createHash, randomUUID } from 'node:crypto'
import { unzipSync, zipSync } from 'fflate'
import { verifyPackage } from '../../src/effects/verify-package'
import sharp from 'sharp'
import { expect, test, vi } from 'vitest'
import { Pool } from 'pg'
import { PrintChecks, printRisks } from '../../src/effects/checks'
import { SYNTHETIC_CONTEXT } from '../../src/products/synthetic-products'
import { emptyEditorDocument, newTextLayer, objectValue, parseEditingContext } from '@toprefs-customizer/design-core'
import { reserveFreePort, startApi } from './support/api-process'

async function data(response: Response) {
  expect(response.status).toBe(200)
  expect(response.headers.get('cache-control')).toContain('no-store')
  return objectValue(objectValue(await response.json()).data)
}

test('非整英寸按两轴较低的有效 PPI 分级，精确边界和略低于边界的值分开处理', () => {
  const document = emptyEditorDocument(SYNTHETIC_CONTEXT)
  const sizes = new Map<string, { width: number; height: number }>()
  for (const [index, pixels] of [90, 180, 90, 180].entries()) {
    const assetId = randomUUID()
    sizes.set(assetId, { width: 400, height: pixels })
    document.regions[0].layers.push({ kind: 'image', id: 'sample-' + index, assetId, xMm: 10, yMm: 10,
      widthMm: 25.4, heightMm: index < 2 ? 15.24 : 15.24001, rotationDeg: 90, flipX: true, flipY: false, opacity: 1 })
  }
  expect(printRisks(SYNTHETIC_CONTEXT, document, sizes)).toMatchObject([
    { layer: 1, ppi: 150, level: 'low' }, { layer: 3, level: 'very-low' }, { layer: 4, level: 'low' },
  ])
})

test('检查号在满十分钟时失效，不能用于创建或下载', () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    const checks = new PrintChecks()
    const create = checks.issue('owner', 'revision', [], true)
    const download = checks.issue('owner', 'revision', [], true, 'job')
    vi.setSystemTime(create.expiresAt - 1)
    expect(checks.require(create.checkId, 'owner', 'revision', false, true)).toBeDefined()
    vi.setSystemTime(download.expiresAt)
    expect(() => checks.require(create.checkId, 'owner', 'revision', false, true)).toThrow()
    expect(() => checks.consume(download.checkId, 'owner', 'revision', false, true, 'job')).toThrow()
  } finally { vi.useRealTimers() }
})

test('制版检查按原件和实际尺寸分级并隔离账号', async () => {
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
    let owner = await login('demo-a')
    const opened = await data(await call('v2/editing-contexts', {}, { productId: '1', variantId: '1' }))
    const document = emptyEditorDocument(parseEditingContext(opened.context))
    const originals: Buffer[] = []
    for (const pixels of [149, 150, 299, 300]) {
      const assetId = randomUUID()
      const png = await sharp({ create: { width: pixels, height: 300, channels: 3, background: '#00ff00' } }).png().toBuffer()
      originals.push(png)
      await data(await fetch(base + 'v1/design-assets/' + assetId, { method: 'POST', body: new Uint8Array(png),
        headers: { ...owner, origin: api.baseUrl, 'X-Mall-Action': 'same-origin', 'Content-Type': 'application/octet-stream' } }))
      document.regions[0].layers.push({ kind: 'image', id: 'logo-' + pixels, assetId, xMm: 10, yMm: 10, widthMm: 25.4,
        heightMm: 25.4, rotationDeg: 90, flipX: true, flipY: false, opacity: 1 })
    }
    const curved = newTextLayer('sample')
    if (curved.kind !== 'text') throw Error('缺少文字')
    curved.curveDeg = 90
    curved.text = '中中中中中\n2026'
    curved.letterSpacingPct = 5
    curved.paragraphSpacingPct = 20
    curved.slantDeg = 12
    document.regions[1].layers.push(curved)
    const save = { document, operationId: randomUUID(), expectedRevision: 0, contextId: opened.contextId }
    const { designId } = await data(await call('v2/designs', owner, save))
    const route = 'v1/designs/' + designId + '/export-checks'
    const input = { purpose: 'production', revision: 1 }
    const other = await login('demo-b')
    expect((await call(route, other, input)).status).toBe(404)
    const start = Date.now()
    let check = await data(await call(route, owner, input))
    expect(check.expiresAt).toBeGreaterThanOrEqual(start + 600000)
    expect(check.expiresAt).toBeLessThanOrEqual(Date.now() + 600000)
    expect(check.risks).toMatchObject([{ ppi: 149, level: 'very-low' }, { ppi: 150, level: 'low' }, { ppi: 299, level: 'low' }])
    const request = { ...input, designId, checkId: check.checkId, operationId: randomUUID(), confirmed: true }
    expect((await call('v1/exports', owner, { ...request, confirmed: false })).status).toBe(400)
    const { database, catalogDir } = loadApiSettings()
    if (process.env.NODE_ENV !== 'test' || database.name !== 'customizer_test' || database.host !== '127.0.0.1' ||
      database.port !== Number(process.env.TEST_DB_PORT) || !catalogDir?.includes('catalog-test-')) throw Error('isolated test only')
    const pool = new Pool({ ...database, database: database.name })
    try {
      expect(check.listed).toBe(true)
      await pool.query("update products set listed=false where external='1' and source='tmart-local'")
      expect((await call('v1/exports', owner, request)).status).toBe(409)
      expect((await data(await call(route, owner, input))).listed).toBe(false)
      await pool.query("update products set listed=true where external='1' and source='tmart-local'")
      expect((await call('v1/exports', owner, request)).status).toBe(409)
      check = await data(await call(route, owner, input))
      request.checkId = check.checkId
      await pool.query("CREATE FUNCTION reject_print_commit() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN RAISE EXCEPTION ''test rollback''; END'")
      await pool.query('CREATE CONSTRAINT TRIGGER reject_print_commit AFTER INSERT ON effect_jobs DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION reject_print_commit()')
      expect((await call('v1/exports', owner, request)).status).toBeGreaterThanOrEqual(500)
      expect((await pool.query('select id from effect_jobs where operation=$1', [request.operationId])).rowCount).toBe(0)
    } finally {
      await pool.query('DROP TRIGGER IF EXISTS reject_print_commit ON effect_jobs')
      await pool.query('DROP FUNCTION IF EXISTS reject_print_commit()')
      await pool.end()
    }
    const job = await data(await call('v1/exports', owner, request))
    expect((await call('v1/exports', owner, { ...request, confirmed: false })).status).toBe(409)
    expect((await call('v1/exports', owner, { designId, revision: 1, purpose: 'effect', operationId: randomUUID() })).status).toBe(409)
    expect((await data(await call('v1/exports', owner, request))).jobId).toBe(job.jobId)
    const jobRoute = 'v1/exports/' + job.jobId
    async function waitForJob(url: string) {
      for (let attempt = 0; attempt < 160; attempt++) {
        const current = await data(await call(url, owner))
        if (current.status === 'succeeded' || current.status === 'failed') return current
        expect(current.files).toEqual([])
        await delay(250)
      }
      throw Error('生成超时')
    }
    expect(await waitForJob(jobRoute)).toMatchObject({ status: 'succeeded', revision: 1, files: [{ key: 'production' }] })
    const download = { key: 'production', confirmed: true, checkId: check.checkId }
    const link = jobRoute + '/download'
    expect((await call(link, other, download)).status).toBe(404)
    expect((await call(link, owner, { ...download, confirmed: false })).status).toBe(400)
    const responses = await Promise.all([call(link, owner, download), call(link, owner, download)])
    expect(responses.map(response => response.status).sort()).toEqual([200, 409])
    const response = responses.find(candidate => candidate.ok)!
    expect(response.headers.get('content-type')).toContain('application/zip')
    expect(response.headers.get('cache-control')).toContain('no-store')
    const zip = Buffer.from(await response.arrayBuffer())
    const entries = unzipSync(zip)
    const digest = (data: Uint8Array) => createHash('sha256').update(data).digest('hex')
    const context = parseEditingContext(opened.context)
    const regionKeys = context.product.faces.flatMap((face, i) => face.regions.map((_, j) => 'regions/face-' + i + '-' + j))
    const textPdf = Buffer.from(entries[regionKeys[1] + '.pdf']).toString('latin1')
    const matrices = textPdf.split('\n').filter(line => line.endsWith(' cm')).slice(2)
    expect(matrices).toHaveLength(9)
    const center = matrices[2].split(' ').map(Number)
    expect(center[2] / center[0]).toBeCloseTo(Math.tan(12 * Math.PI / 180), 3)
    expect(Number(matrices[5].split(' ')[1])).toBeLessThan(0)
    expect(Number(matrices[8].split(' ')[1])).toBeGreaterThan(0)
    expect(Number(matrices[0].split(' ')[1])).toBeLessThan(0)
    expect(Number(matrices[4].split(' ')[1])).toBeGreaterThan(0)
    const ink = await sharp(entries[regionKeys[1] + '.png']).trim().toBuffer({ resolveWithObject: true })
    expect(ink.info.height).toBeGreaterThan(2 * curved.fontSizeMm * 300 / 25.4)
    const effects = ['face-0', 'face-1', 'overview'].map(key => ({ key, digest: digest(entries['effects/' + key + '.png']) }))
    const assets = originals.map((original, index) => {
      const layer = document.regions[0].layers[index]
      if (layer.kind !== 'image') throw Error('缺少图片')
      expect(Buffer.from(entries['originals/image-' + index + '.png']).equals(original)).toBe(true)
      return { local: layer.assetId, mime: 'image/png', digest: digest(original) }
    })
    const verify = (bytes: Buffer) => verifyPackage(bytes, context, document, 1, effects, assets)
    await verify(zip)
    await verify(Buffer.from(zipSync(entries, { level: 0 })))
    const pngName = 'regions/face-0-0.png'
    const pdfName = 'regions/face-0-0.pdf'
    const png = Buffer.from(entries[pngName])
    const pdf = Buffer.from(entries[pdfName])
    const brokenEnd = Buffer.from(png)
    brokenEnd[brokenEnd.length - 1] ^= 1
    const brokenIndex = Buffer.from(pdf)
    const xref = pdf.lastIndexOf('\nxref\n')
    expect(xref).toBeGreaterThan(0)
    const firstOffset = pdf.indexOf('\n', pdf.indexOf('65535 f', xref)) + 1
    expect(firstOffset).toBeGreaterThan(xref)
    brokenIndex.write('0000000001', firstOffset, 'ascii')
    const suffixIndex = Buffer.from(pdf)
    const objectEleven = pdf.indexOf('\n11 0 obj\n') + 1
    expect(objectEleven).toBeGreaterThan(0)
    suffixIndex.write(String(objectEleven + 1).padStart(10, '0'), firstOffset, 'ascii')
    const brokenPage = Buffer.from(pdf)
    const transform = pdf.indexOf('1 0 0 -1 0 ')
    expect(transform).toBeGreaterThan(0)
    brokenPage.write('invalid', transform, 'ascii')
    const shiftedPage = Buffer.from(pdf)
    shiftedPage.write('9', transform + '1 0 0 -1 0 '.length, 'ascii')
    const scaledPage = Buffer.from(pdf)
    const scale = pdf.indexOf('2.834646 0 0 2.834646 0 0 cm', transform)
    expect(scale).toBeGreaterThan(transform)
    scaledPage.write('9', scale, 'ascii')
    const brokenImage = Buffer.from(pdf)
    const imageObject = pdf.indexOf('/Subtype /Image')
    expect(imageObject).toBeGreaterThan(0)
    const imageStart = pdf.indexOf('stream\n', imageObject) + 7
    expect(imageStart).toBeGreaterThan(imageObject)
    brokenImage[imageStart] ^= 1
    const damaged: [string, string, Buffer][] = [
      ['missing IEND', pngName, png.subarray(0, -12)],
      ['IEND CRC', pngName, brokenEnd],
      ['xref offset', pdfName, brokenIndex],
      ['xref inside object number', pdfName, suffixIndex],
      ['page content', pdfName, brokenPage],
      ['page translation', pdfName, shiftedPage],
      ['millimetre scale', pdfName, scaledPage],
      ['embedded bitmap', pdfName, brokenImage],
    ]
    for (const [label, name, data] of damaged) {
      const manifest = JSON.parse(Buffer.from(entries['manifest.json']).toString('utf8'))
      const file = manifest.files.find((entry: { name: string }) => entry.name === name)
      file.bytes = data.length
      file.sha256 = digest(data)
      const changed = { ...entries, [name]: data, 'manifest.json': Buffer.from(JSON.stringify(manifest)) }
      await expect.soft(verify(Buffer.from(zipSync(changed, { level: 0 }))), label).rejects.toThrow()
    }
    for (const name of ['specification.pdf', 'regions/face-0-0.pdf', 'regions/face-0-0.png', 'width', 'generator', 'font']) {
      const changed = { ...entries }
      const manifest = JSON.parse(Buffer.from(entries['manifest.json']).toString('utf8'))
      const file = manifest.files.find((entry: { name: string }) => entry.name === name)
      if (file) {
        const data = Buffer.from(entries[name])
        const end = name === 'specification.pdf' ? 5 : name.endsWith('.png') ? data.indexOf('IDAT') + 4 : data.indexOf(']', data.indexOf('/MediaBox')) + 1
        expect(end).toBeGreaterThan(0)
        changed[name] = data.subarray(0, end)
        file.bytes = end
        file.sha256 = digest(changed[name])
      } else if (name === 'width') {
        manifest.files.find((entry: { name: string }) => entry.name === 'regions/face-0-0.png').width = 1
      } else manifest[name] = 'incorrect'
      changed['manifest.json'] = Buffer.from(JSON.stringify(manifest))
      await expect.soft(verify(Buffer.from(zipSync(changed, { level: 0 }))), name).rejects.toThrow()
    }
    const recheck = () => call(route, owner, { ...input, jobId: job.jobId }).then(data)
    const next = await recheck()
    expect(next.checkId).not.toBe(check.checkId)
    expect(next.risks).toEqual(check.risks)
    const retry = await call(link, owner, { ...download, checkId: next.checkId })
    expect(Buffer.from(await retry.arrayBuffer()).equals(zip)).toBe(true)
    const directory = path.join(catalogDir, 'effects', String(job.jobId))
    await writeFile(path.join(directory, 'production.zip'), 'corrupt', { flag: 'r+' })
    expect((await call(link, owner, { ...download, checkId: (await recheck()).checkId })).status).toBe(503)
    expect(await data(await call(jobRoute, owner))).toMatchObject({ status: 'failed', files: [] })
    await expect(access(directory)).rejects.toMatchObject({ code: 'ENOENT' })
    const fresh = await data(await call(route, owner, input))
    const replacement = await data(await call('v1/exports', owner, { ...request, checkId: fresh.checkId, operationId: randomUUID() }))
    const replacementRoute = 'v1/exports/' + replacement.jobId
    expect(['queued', 'running']).toContain(replacement.status)
    const updated = { ...save, operationId: randomUUID(), expectedRevision: 1, document: emptyEditorDocument(parseEditingContext(opened.context)) }
    await data(await call('v2/designs/' + designId, owner, updated, 'PUT'))
    expect(await waitForJob(replacementRoute)).toMatchObject({ status: 'succeeded', revision: 1 })
    expect((await call(route, owner, input)).status).toBe(409)
    const originalCheck = await data(await call(route, owner, { ...input, jobId: replacement.jobId }))
    expect(originalCheck.risks).toEqual(check.risks)
    const oldLink = replacementRoute + '/download'
    const oldDownload = { ...download, checkId: originalCheck.checkId }
    expect((await call(oldLink, owner, { ...oldDownload, confirmed: false })).status).toBe(400)
    const interrupted = await call(oldLink, owner, oldDownload)
    expect(interrupted.status).toBe(200)
    await interrupted.body?.cancel()
    expect((await call(oldLink, owner, oldDownload)).status).toBe(409)
    const reissued = await data(await call(route, owner, { ...input, jobId: replacement.jobId }))
    const oldBytes = await call(oldLink, owner, { ...download, checkId: reissued.checkId })
    expect(Buffer.from(await oldBytes.arrayBuffer()).includes(originals[0])).toBe(true)
    const current = { ...input, revision: 2 }
    const startCurrent = async () => {
      const receipt = await data(await call(route, owner, current))
      expect(receipt.risks).toEqual([])
      return data(await call('v1/exports', owner, { ...current, designId, operationId: randomUUID(), checkId: receipt.checkId, confirmed: false }))
    }
    const recovery = new Pool({ ...database, database: database.name })
    try {
      await recovery.query("update products set listed=false where external='1' and source='tmart-local'")
      expect((await call(oldLink, owner, { ...download, checkId: fresh.checkId })).status).toBe(409)
      const delisted = await data(await call(route, owner, { ...input, jobId: replacement.jobId }))
      expect(delisted.listed).toBe(false)
      const result = await call(oldLink, owner, { ...download, checkId: delisted.checkId })
      expect(result.status).toBe(200)
      await result.arrayBuffer()
      await recovery.query("update products set listed=true where external='1' and source='tmart-local'")
      expect((await call(oldLink, owner, { ...download, checkId: fresh.checkId })).status).toBe(409)
      const expiry = await recovery.query("select expires between now() + interval '23 hours 55 minutes' and now() + interval '24 hours' as valid from effect_jobs where id=$1", [replacement.jobId])
      expect(expiry.rows[0].valid).toBe(true)
      await recovery.query("update effect_jobs set expires=now() - interval '1 second' where id=$1", [replacement.jobId])
      expect((await call(replacementRoute, owner)).status).toBe(404)
      const running = await startCurrent()
      expect(['running', 'queued']).toContain(running.status)
      await api.stop()
      api = await launch()
      base = api.baseUrl + '/api/'
      owner = await login('demo-a')
      expect(await data(await call('v1/exports/' + running.jobId, owner))).toMatchObject({ status: 'failed', files: [] })
      for (const id of [replacement.jobId, running.jobId]) {
        await expect(access(path.join(catalogDir, 'effects', String(id)))).rejects.toMatchObject({ code: 'ENOENT' })
      }
      const retryJob = await startCurrent()
      expect(await waitForJob('v1/exports/' + retryJob.jobId)).toMatchObject({ status: 'succeeded', revision: 2 })
      await recovery.query("update products set listed=false where external='1' and source='tmart-local'")
      const clean = await data(await call(route, owner, { ...current, jobId: retryJob.jobId }))
      expect(clean).toMatchObject({ listed: false, risks: [] })
      const cleanLink = 'v1/exports/' + retryJob.jobId + '/download'
      const cleanDownload = { key: 'production', checkId: clean.checkId, confirmed: false }
      expect((await call(cleanLink, owner, cleanDownload)).status).toBe(400)
      const accepted = await call(cleanLink, owner, { ...cleanDownload, confirmed: true })
      expect(accepted.status).toBe(200)
      await accepted.arrayBuffer()
      const delistedCheck = await data(await call(route, owner, current))
      const create = { ...current, designId, operationId: randomUUID(), checkId: delistedCheck.checkId, confirmed: false }
      expect((await call('v1/exports', owner, create)).status).toBe(400)
      const confirmedJob = await data(await call('v1/exports', owner, { ...create, confirmed: true }))
      expect(await waitForJob('v1/exports/' + confirmedJob.jobId)).toMatchObject({ status: 'succeeded', revision: 2 })
      expect((await data(await call('v2/designs/' + designId, owner))).revision).toBe(2)
    } finally { await recovery.end() }
  } finally { await api.stop() }
}, 90000)
