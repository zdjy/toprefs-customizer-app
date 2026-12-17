// Run after npm run check: node --test tools/catalog-recovery.test.cjs
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { randomUUID, createHash } = require('node:crypto')
const { spawnSync } = require('node:child_process')
const fs = require('node:fs/promises')
const path = require('node:path')
const { tmpdir } = require('node:os')
const { Pool } = require('pg')
const { ROOT, load } = require('./environment.cjs')
const { loadApiSettings } = require('../apps/api/dist/config/env')
const { DatabaseService } = require('../apps/api/dist/database/database.service')
const { DesignsService } = require('../apps/api/dist/designs/service')
const { CatalogService } = require('../apps/api/dist/catalog/service')
const { emptyEditorDocument } = require('@toprefs-customizer/design-core')
const sharp = require('sharp')

test('商品导入与私有原件的故障恢复', async t => {
  const { database } = await import('./compose.mjs')
  const env = { ...process.env, ...load('test'), COMPOSE_PROJECT_NAME: 'toprefs-customizer-recovery-' + randomUUID() }
  const db = database(env)
  if (db.exists()) throw Error('需要空的独立测试项目')
  const dir = await fs.mkdtemp(path.join(tmpdir(), 'catalog-test-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  env.PRODUCT_STORAGE_DIR = dir
  env.ENABLE_PRODUCT_CATALOG = '1'
  const settings = loadApiSettings(env)
  assert.equal(settings.database.host, '127.0.0.1')
  assert.equal(settings.database.name, 'customizer_test')
  assert.equal(settings.catalogDir, dir)
  t.after(() => db.remove())
  db.up()
  const run = (...args) => spawnSync(process.execPath, args, { cwd: ROOT, env, encoding: 'utf8' }).status
  assert.equal(run('tools/drizzle.mjs', 'migrate', '--test'), 0)
  const pool = new Pool({ ...settings.database, database: settings.database.name })
  try {
    const reload = () => run('tools/import-catalog.cjs', '--test')
    await t.test('写入商品失败时清理本批新图，重跑不重复发布且保留已有文件', async () => {
      const products = path.join(dir, 'products')
      await pool.query('alter table products add constraint interrupt_batch check (false) not valid')
      assert.equal(reload(), 1)
      assert.deepEqual(await fs.readdir(dir), [])
      assert.equal((await pool.query('select id from products')).rowCount, 0)
      await pool.query('alter table products drop constraint interrupt_batch')
      assert.equal(reload(), 0)
      const before = await fs.readdir(products)
      assert.ok(before.length > 0)
      const publications = () => pool.query('select * from product_publications order by product')
      const initial = await publications()
      assert.equal(initial.rowCount, 16)
      await pool.query('alter table product_versions add constraint interrupt_versions check (false) not valid')
      assert.equal(reload(), 1)
      assert.deepEqual((await publications()).rows, initial.rows)
      assert.deepEqual(await fs.readdir(products), before)
      await pool.query('alter table product_versions drop constraint interrupt_versions')
      assert.equal(reload(), 0)
      assert.deepEqual((await publications()).rows, initial.rows)
      assert.equal((await pool.query('select id from product_versions')).rowCount, 16)
      assert.equal((await pool.query('select id from product_variants')).rowCount, 127)
    })
    if (!t.passed && !(await pool.query('select id from products')).rowCount) return
    await t.test('启动回收跨账号暂存，保留已绑定、续期与未过期原件', async () => {
      const store = new DatabaseService(settings)
      const service = new DesignsService(store, settings)
      const catalog = new CatalogService(store, settings)
      try {
        const bytes = await sharp({ create: { width: 32, height: 32, channels: 3, background: 'blue' } }).png().toBuffer()
        const stage = async (owner, expired) => {
          const local = randomUUID()
          await service.upload(owner, local, bytes)
          const sql = expired ? "update design_assets set created=now()-interval '25 hours' where local=$1 returning id" : 'select id from design_assets where local=$1'
          const { rows: [row] } = await pool.query(sql, [local])
          return { local, file: path.join(dir, 'private', row.id) }
        }
        const linked = await stage('alpha', true)
        const choice = { productId: '1', variantId: '2' }
        const { context, contextId } = await catalog.open(choice)
        const document = emptyEditorDocument(context)
        document.regions[0].layers.push({ kind: 'image', id: randomUUID(), assetId: linked.local, widthMm: 8, heightMm: 8, xMm: 5, yMm: 5, rotationDeg: 0, flipX: false, flipY: false, opacity: 1 })
        const receipt = await service.save('alpha', { operationId: randomUUID(), contextId, expectedRevision: 0, document })
        const renewed = await stage('alpha', true)
        await fs.writeFile(renewed.file, 'damaged')
        await service.upload('alpha', renewed.local, bytes)
        const fresh = await stage('beta', false)
        const expired = [await stage('alpha', true), await stage('beta', true)]
        await service.onModuleInit()
        const retained = [linked, renewed, fresh]
        assert.deepEqual((await pool.query('select local from design_assets')).rows.map(x => x.local).sort(), retained.map(x => x.local).sort())
        for (const asset of retained) assert.deepEqual(await fs.readFile(asset.file), bytes)
        for (const asset of expired) await assert.rejects(fs.stat(asset.file), { code: 'ENOENT' })
        assert.deepEqual((await service.detail('alpha', receipt.designId)).document, document)
        await assert.rejects(service.bytes('beta', linked.local), { status: 404 })
        const image = (await catalog.detail('1')).image
        const actual = await fs.readFile(path.join(dir, 'products', image))
        assert.equal(createHash('sha256').update(actual).digest('hex'), image.split('.')[0])
      } finally {
        service.onModuleDestroy()
        await store.onModuleDestroy()
      }
    })
  } finally { await pool.end() }
})
