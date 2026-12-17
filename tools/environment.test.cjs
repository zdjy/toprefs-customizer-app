const assert = require('node:assert/strict')
const test = require('node:test')
const fs = require('node:fs')
const path = require('node:path')
const { tmpdir } = require('node:os')
const { load } = require('./environment.cjs')

test('命令选模式；本机覆盖只用于开发，示例不参与', t => {
  const root = fs.mkdtempSync(path.join(tmpdir(), 'env-test-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const put = (file, text) => fs.writeFileSync(path.join(root, file), text)
  put('.env.example', 'DB_HOST=invalid')
  assert.equal(load('development', {}, root).API_PORT, '3210')
  put('.env', 'API_PORT=4000\nWEB_PORT=5000\nNODE_ENV=production')
  put('.env.development', 'API_PORT=4001')
  assert.equal(load('development', {}, root).API_PORT, '4001')
  put('.env.local', 'API_PORT=4002\nENABLE_MALL_MOCK=1')
  assert.equal(load('development', {}, root).API_PORT, '4002')
  assert.equal(load('development', { API_PORT: '4003' }, root).API_PORT, '4003')
  put('.env.test', 'API_PORT=4004')
  const env = load('test', { DB_PORT: '4005', PRODUCT_STORAGE_DIR: 'private' }, root)
  assert.equal(env.API_PORT, '4004')
  assert.equal(env.WEB_PORT, '5000')
  assert.equal(env.NODE_ENV, 'test')
  assert.equal(env.DB_PORT, env.TEST_DB_PORT)
  assert.equal(env.DB_NAME, 'customizer_test')
  assert.ok(!env.PRODUCT_STORAGE_DIR)
  assert.equal(load('production', {}, root).API_PORT, '4000')
  put('.env.production', 'ENABLE_MALL_MOCK=1')
  assert.throws(() => load('production', {}, root), /生产/)
})

test('拒绝非本机目标、连接串、非法端口与生产练习模式', () => {
  for (const env of [{ DB_HOST: 'remote' }, { API_HOST: '0.0.0.0' }, { DATABASE_URL: 'invalid' },
    { PRODUCT_STORAGE_DIR: 'apps/web/public' }, { WEB_PORT: '3e3' }, { DB_PORT: '65536' }, { TEST_DB_NAME: 'customizer' }]) {
    assert.throws(() => load('development', env, tmpdir()))
  }
  for (const key of ['ENABLE_MALL_MOCK', 'ENABLE_PRODUCT_CATALOG', 'ENABLE_TECHNICAL_CHECKS']) {
    assert.throws(() => load('production', { [key]: '1' }), /生产/)
  }
})
