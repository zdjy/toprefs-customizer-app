const { readFileSync } = require('node:fs')
const path = require('node:path')
const { parseEnv } = require('node:util')
const ROOT = path.resolve(__dirname, '..')
const defaults = {
  API_PORT: '3210', WEB_PORT: '5183', API_DEGRADED_PORT: '3211', WEB_DEGRADED_PORT: '5184',
  CLOSED_DB_PORT: '55439', DB_HOST: '127.0.0.1', DB_PORT: '55432', DB_NAME: 'customizer',
  DB_USER: 'customizer', TEST_DB_PORT: '55433', TEST_DB_NAME: 'customizer_test',
  ENABLE_MALL_MOCK: '0', ENABLE_PRODUCT_CATALOG: '0', ENABLE_TECHNICAL_CHECKS: '0',
  ENABLE_PRACTICE_ADMIN: '0',
}
const flags = Object.keys(defaults).filter(key => key.startsWith('ENABLE_'))
const keys = [...Object.keys(defaults), 'DB_PASSWORD', 'DATABASE_URL', 'HOST', 'API_HOST', 'WEB_HOST',
  'PRODUCT_STORAGE_DIR', 'CONTROL_CHECK_DIR', 'PLAYWRIGHT_CHANNEL', 'COMPOSE_PROJECT_NAME', 'LOCAL_MALL_PORT']

function load(mode, inherited = process.env, root = ROOT) {
  if (!['development', 'test', 'production'].includes(mode)) throw Error('环境模式无效')
  const files = ['.env', `.env.${mode}`]
  if (mode === 'development') files.push('.env.local')
  const env = { ...defaults, NODE_ENV: mode }
  // 只采纳应用字段，不能用配置文件改变 Node、Docker 或 Vite 本身的运行方式。
  const merge = source => {
    for (const key of keys) if (source[key] !== undefined) env[key] = source[key]
  }
  for (const file of files) {
    try { merge(parseEnv(readFileSync(path.join(root, file), 'utf8'))) }
    catch (error) { if (error.code !== 'ENOENT') throw Error(`无法读取 ${file}`) }
  }
  merge(inherited)
  for (const key of flags) if (!['0', '1'].includes(env[key])) throw Error(`${key} 必须为 0 或 1`)
  if (mode === 'production') {
    if (flags.some(key => env[key] === '1') || env.CONTROL_CHECK_DIR || env.PRODUCT_STORAGE_DIR) {
      throw Error('生产模式禁止模拟、练习目录和技术检查')
    }
    return env
  }
  for (const key of ['DB_HOST', 'HOST', 'WEB_HOST', 'API_HOST']) {
    if (env[key] !== undefined && env[key] !== '127.0.0.1') throw Error(`${key} 只允许 127.0.0.1`)
  }
  if (env.DATABASE_URL) throw Error('本机命令禁止 DATABASE_URL')
  if (env.TEST_DB_NAME !== 'customizer_test' || (mode === 'development' && env.DB_NAME !== 'customizer')) {
    throw Error('仅允许约定的本机开发库与测试库')
  }
  if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(env.DB_USER) || (env.DB_PASSWORD !== undefined &&
      (!env.DB_PASSWORD || env.DB_PASSWORD.trim() !== env.DB_PASSWORD))) throw Error('数据库用户或口令格式无效')
  for (const key of Object.keys(defaults).filter(k => k.endsWith('_PORT'))) {
    if (!/^[1-9]\d{0,4}$/.test(env[key]) || Number(env[key]) > 65535) throw Error(`${key} 端口无效`)
  }
  if (mode === 'development' && env.PRODUCT_STORAGE_DIR !== undefined) {
    const storage = env.PRODUCT_STORAGE_DIR.trim()
    const relative = path.relative(path.resolve(root, '.local-preview'), path.resolve(root, storage))
    if (!storage || !relative || relative.startsWith('..') || path.isAbsolute(relative) || /^[\/]{2}/.test(storage)) {
      throw Error('PRODUCT_STORAGE_DIR 必须是本仓 .local-preview 下的独立私有目录')
    }
    env.PRODUCT_STORAGE_DIR = storage
  }
  if (mode === 'test') {
    env.DB_NAME = env.TEST_DB_NAME
    env.DB_PORT = env.TEST_DB_PORT
    env.PRODUCT_STORAGE_DIR = ''
    env.CONTROL_CHECK_DIR = ''
    for (const key of flags) env[key] = '0'
  }
  return env
}
module.exports = { load, ROOT }
