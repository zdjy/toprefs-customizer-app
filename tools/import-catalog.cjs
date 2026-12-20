// Local snapshot or offline TMart responses. No network access.
const fs = require('node:fs/promises')
const path = require('node:path')
const { createHash } = require('node:crypto')
const { and, eq, sql } = require('drizzle-orm')
const { DatabaseService } = require('../apps/api/dist/database/database.service')
const { loadApiSettings } = require('../apps/api/dist/config/env')
const { products, variants, versions, published } = require('../apps/api/dist/catalog/tables')
const { loadMall } = require('../apps/api/dist/mall/fixtures')
const { SYNTHETIC_CONTEXT } = require('../apps/api/dist/products/synthetic-products')
const { adaptSnapshot, adaptTMart, externalId, LOCAL_SOURCE } = require('../apps/api/dist/catalog/adapter')

// An offline capture is a patch to this local catalog. Absence is not a deletion.
// Only a recorded product 404 may withdraw an existing publication.
function offlineProducts(capture, files) {
  const { catalog, details, images = {} } = capture
  if (catalog?.ok !== true || !Array.isArray(catalog.products) || !Array.isArray(catalog.categories)) {
    throw Error('incomplete catalog')
  }
  const categories = new Map()
  for (const entry of catalog.categories) {
    const id = externalId(entry.id)
    if (categories.has(id) || typeof entry.name !== 'string') throw Error('invalid category')
    categories.set(id, entry.name)
  }
  const resolve = relative => {
    if (!Object.hasOwn(images, relative)) throw Error('unrecorded image')
    const filename = images[relative]
    if (filename === null) return null
    if (!files.has(filename)) throw Error('unverified image')
    return filename
  }
  const seen = new Set()
  const result = []
  for (const row of catalog.products) {
    const id = externalId(row.id)
    if (seen.has(id)) throw Error('duplicate product')
    seen.add(id)
    const detail = details?.[id]
    if (detail?.status === 404 && detail.error === 'not_found') {
      result.push({ id, removed: true })
      continue
    }
    if (detail?.status !== undefined && detail.status !== 200) throw Error('product unavailable')
    const item = adaptTMart(row, detail, resolve)
    if (item.categoryId != null && categories.has(item.categoryId)) item.category = categories.get(item.categoryId)
    result.push(item)
  }
  return result
}
const digest = bytes => createHash('sha256').update(bytes).digest('hex')
async function run() {
  const test = process.argv.includes('--test')
  if (process.env.NODE_ENV === 'production' || (!test && process.env.NODE_ENV === 'test')) throw Error('local only')
  const { load } = require('./environment.cjs')
  const env = load(test ? 'test' : 'development')
  if (test) {
    const dir = process.env.PRODUCT_STORAGE_DIR
    if (!dir || path.dirname(dir) !== path.resolve(require('node:os').tmpdir()) ||
        !/^catalog-test-[a-zA-Z0-9]+$/.test(path.basename(dir)) || (await fs.lstat(dir)).isSymbolicLink()) throw Error('temporary directory required')
    env.PRODUCT_STORAGE_DIR = dir
    env.ENABLE_PRODUCT_CATALOG = '1'
  }
  const { database } = await import('./compose.mjs')
  database(env).verify()
  Object.assign(process.env, env)
  const settings = loadApiSettings()
  if (!settings.catalogDir || !['development','test'].includes(process.env.NODE_ENV) || settings.database.host !== '127.0.0.1' ||
      settings.database.name !== (process.env.NODE_ENV === 'test' ? 'customizer_test' : 'customizer') || process.env.DATABASE_URL) throw Error('local only')
  const store = new DatabaseService(settings)
  const directory = path.resolve(settings.catalogDir, 'products')
  const created = new Set()
  let madeDirectory = false
  try {
    await store.db.transaction(async tx => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('tmart-local-import'))`)
      if (!test && !process.argv.includes('--refresh')) {
        const { rows: [state] } = await tx.execute(sql`
          select (select count(*) from products where source = 'tmart-local') as total,
            (select count(*) from product_publications p join product_versions v
              on v.id = p.version and v.product = p.product join products i on i.id = p.product where i.source = 'tmart-local') as published,
            exists(select from designs) or exists(select from design_assets)
              or exists(select from product_versions) or exists(select from product_variants)
              or exists(select from editing_contexts) as related`)
        if (Number(state.total)) {
          if (state.total !== state.published || !(await fs.readdir(directory)).length) throw Error('incomplete catalog')
          console.log('已有商品目录，跳过导入。')
          return
        }
        const entries = await fs.readdir(settings.catalogDir).catch(error => {
          if (error.code !== 'ENOENT') throw error
          return []
        })
        if (state.related || entries.length) throw Error('nonempty storage')
      }
      const requested = process.argv.filter(arg => arg.startsWith('--product-template='))
      const mappings = new Set(requested.map(arg => arg.slice('--product-template='.length)))
      if (mappings.size !== requested.length) throw Error('duplicate product mapping')
      const source = LOCAL_SOURCE
      const offline = process.argv.includes('--offline')
      const { snapshot, images } = loadMall(undefined, false, true)
      const sourceDir = 'fixtures/mock/mall/tmart'
      const originals = offline ? [] : JSON.parse(await fs.readFile(`${sourceDir}/catalog.json`, 'utf8'))
      const approved = require('../fixtures/mock/mall/tmart/templates.json')
      const manifest = require('../fixtures/mock/mall/tmart/digests.json')
      const files = new Map()
      if (images.size !== Object.keys(manifest).length) throw Error('manifest mismatch')
      for (const [name, file] of images) {
        const data = await fs.readFile(file)
        const hash = digest(data)
        if (hash !== manifest[name]) throw Error('image mismatch')
        files.set(name, { name: hash + path.extname(name), data })
      }
      madeDirectory = Boolean(await fs.mkdir(directory, { recursive: true }))
      for (const file of files.values()) {
        const target = path.join(directory, file.name)
        const handle = await fs.open(target, 'wx').catch(error => {
          if (error.code !== 'EEXIST') throw error
          return null
        })
        if (handle) {
          created.add(file.name)
          try { await handle.writeFile(file.data) } finally { await handle.close() }
        }
        if (!(await fs.readFile(target)).equals(file.data)) throw Error('storage mismatch')
      }
      const items = offline
        ? offlineProducts(JSON.parse(await fs.readFile(`${sourceDir}/offline.json`, 'utf8')), files)
        : snapshot.map(parsed => adaptSnapshot(parsed, originals.find(row => row.id === parsed.id)))
      for (const item of items) {
        const external = item.id
        const [reserved] = await tx.select({ id: products.id }).from(products)
          .where(and(eq(products.source, 'practice-draft'), eq(products.external, external)))
        if (reserved) throw Error('商品编号已由练习商品占用')
        if (item.removed) {
          await tx.update(products).set({ listed: false, availabilityRevision: sql`${products.availabilityRevision} + 1` })
            .where(and(eq(products.source, source), eq(products.external, external), eq(products.listed, true)))
          continue
        }
        const [product] = await tx.insert(products).values({ source, external })
          .onConflictDoUpdate({ target: [products.source, products.external], set: { external } }).returning()
        if (item.image) item.image = files.get(item.image).name
        const templates = {}
        if (mappings.delete(external)) {
          if (item.variants.length) throw Error('conflicting template levels')
          templates.product = SYNTHETIC_CONTEXT
        }
        for (const variant of item.variants) {
          const sku = variant.sku
          if (sku !== null && typeof sku !== 'string') throw Error('sku')
          await tx.insert(variants).values({ product: product.id, external: variant.id, sku })
            .onConflictDoUpdate({ target: [variants.product, variants.external], set: { sku } })
          if (variant.image) variant.image = files.get(variant.image).name
          if (approved[`${external}:${variant.id}`] === SYNTHETIC_CONTEXT.product.id) {
            templates[variant.id] = SYNTHETIC_CONTEXT
          }
        }
        const hash = digest(JSON.stringify({ item, templates }))
        await tx.insert(versions).values({ product: product.id, digest: hash, item, templates }).onConflictDoNothing()
        const [version] = await tx.select({ id: versions.id }).from(versions)
          .where(and(eq(versions.product, product.id), eq(versions.digest, hash)))
        const [previous] = await tx.select({ version: published.version }).from(published).where(eq(published.product, product.id))
        if (previous?.version === version.id) continue
        await tx.update(products).set({ availabilityRevision: product.availabilityRevision + 1 }).where(eq(products.id, product.id))
        await tx.insert(published).values({ product: product.id, version: version.id })
          .onConflictDoUpdate({ target: published.product, set: { version: version.id } })
      }
      if (mappings.size) throw Error('unknown product mapping')
    })
  } catch (error) {
    // Reacquire the import lock: another batch or an uncertain commit may now reference these files.
    if (created.size || madeDirectory) await store.db.transaction(async tx => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('tmart-local-import'))`)
      for (const { item } of await tx.select({ item: versions.item }).from(versions)) {
        created.delete(item.image)
        for (const variant of item.variants) created.delete(variant.image)
      }
      for (const name of created) await fs.rm(path.join(directory, name), { force: true })
      if (madeDirectory && !(await fs.readdir(directory)).length) await fs.rmdir(directory)
    })
    throw error
  } finally {
    await store.onModuleDestroy()
  }
}
if (require.main === module) run().catch(() => {
  process.stderr.write('商品导入停止，请核对本机库、已有目录完整性和私有文件，勿重置。')
  process.exitCode = 1
})
module.exports = { offlineProducts }
