import { Pool } from 'pg'
import { loadApiSettings } from '../../src/config/env'
import { randomUUID } from 'node:crypto'
import { expect, test } from 'vitest'
import { emptyEditorDocument, objectValue, parseEditingContext } from '@toprefs-customizer/design-core'
import { reserveFreePort, startApi } from './support/api-process'

async function data(response: Response) {
  expect(response.status).toBe(200)
  expect(response.headers.get('cache-control')).toContain('no-store')
  return objectValue(objectValue(await response.json()).data)
}

test('商品级保存后发布规格版，旧设计仍使用原模板与空规格', async () => {
  const launch = async () => startApi({ API_PORT: String(await reserveFreePort()), ENABLE_MALL_MOCK: '1' })
  const api = await launch()
  function call(route: string, customer: Record<string, string>, body?: object) {
    return fetch(`${api.baseUrl}/api/${route === 'session' ? 'v1' : 'v2'}/${route}`, {
      method: body ? 'POST' : 'GET',
      headers: { origin: api.baseUrl, 'Content-Type': 'application/json', 'X-Mall-Action': 'same-origin', ...customer },
      body: body ? JSON.stringify(body) : undefined,
    })
  }
  async function login(name: string) {
    const response = await call('session', {}, { identifier: name, password: `${name}-test` })
    const { id } = await data(response)
    const cookie = response.headers.get('set-cookie')?.split(';')[0]
    if (!cookie || typeof id !== 'string') throw new Error('模拟登录未成功')
    return { cookie, 'X-Expected-Account': id }
  }
  try {
    const owner = await login('demo-a')
    expect(await data(await call('session', owner))).toEqual({ status: 'authenticated', id: 'a', name: '练习客户 A',
      membership: { label: '练习会员', active: true, expiresOn: null } })
    const catalog = await data(await call('products', {}))
    expect(catalog.items).toHaveLength(16)
    if (!Array.isArray(catalog.items)) throw Error('missing products')
    expect(catalog.items.flatMap(item => item.variants)).toHaveLength(127)
    const open = (input: object) => call('editing-contexts', {}, input)
    const missingTemplate = await open({ productId: '9', variantId: null })
    expect(missingTemplate.status).toBe(409)
    const ordinaryConflict = objectValue(await missingTemplate.json())
    expect(ordinaryConflict.error).toMatchObject({ code: 'conflict' })
    expect(ordinaryConflict.error).not.toHaveProperty('details.reason', 'client_upgrade_required')
    for (const id of ['10', '11', '13']) {
      expect((await open({ productId: id, variantId: null })).status).toBe(409)
    }
    expect((await open({ productId: '6' })).status).toBe(400)
    expect((await open({ productId: '1', variantId: null })).status).toBe(400)
    expect((await open({ productId: '6', variantId: '2' })).status).toBe(400)
    const choice = { productId: '6', variantId: null }
    const opened = await data(await open(choice))
    expect(opened.variantId).toBeNull()
    const document = emptyEditorDocument(parseEditingContext(opened.context))
    const receipt = await data(await call('designs', owner, {
      contextId: opened.contextId, expectedRevision: 0, operationId: randomUUID(), document,
    }))
    const { database, catalogDir } = loadApiSettings()
    if (process.env.NODE_ENV !== 'test' || database.name !== 'customizer_test' || database.host !== '127.0.0.1' ||
        database.port !== Number(process.env.TEST_DB_PORT) || !catalogDir?.includes('catalog-test-')) throw Error('isolated test only')
    const pool = new Pool({ ...database, database: database.name })
    try {
      const published = await pool.query(`with next_version as (
        insert into product_versions(product, digest, item, templates)
        select v.product, repeat('f',64), jsonb_set(v.item, '{variants}', '[{"id":"901","label":"新增规格","price":"0.00","soldOut":false}]'),
          jsonb_build_object('901', v.templates->'product') from product_versions v
          join products p on p.id=v.product where p.external='6' and p.source='tmart-local' returning id, product)
        update product_publications p set version=n.id from next_version n where n.product=p.product`)
      expect(published.rowCount).toBe(1)
      await pool.query(`insert into product_variants(product,external) select id,'901' from products where external='6'`)
    } finally { await pool.end() }
    expect((await open(choice)).status).toBe(400)
    expect((await open({ productId: '6', variantId: '901' })).status).toBe(200)
    const detail = 'designs/' + receipt.designId
    for (const path of ['designs', detail]) {
      const legacy = await fetch(`${api.baseUrl}/api/v1/${path}`, { headers: owner })
      expect(legacy.status).toBe(409)
      expect(legacy.headers.get('cache-control')).toContain('no-store')
      const envelope = objectValue(await legacy.json())
      expect(envelope.error).toEqual({
        code: 'conflict', message: '请升级客户端后再打开商品或设计',
        details: { reason: 'client_upgrade_required' },
      })
      expect(envelope.data ?? null).toBeNull()
    }
    expect(await data(await call(detail, owner))).toMatchObject({ variantId: null, context: opened.context, document, revision: 1 })
    expect(await data(await call('designs', owner))).toMatchObject({ items: [{ variantId: null }] })
    expect((await call(detail, await login('demo-b'))).status).toBe(404)
  } finally { await api.stop() }
}, 30000)
