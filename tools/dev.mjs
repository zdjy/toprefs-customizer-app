import { spawn, spawnSync } from 'node:child_process'
import { readdirSync, readFileSync, existsSync } from 'node:fs'
import { createServer } from 'node:net'
import { createInterface } from 'node:readline'
import { setTimeout as delay } from 'node:timers/promises'
import { load, ROOT } from './environment.cjs'
import { database } from './compose.mjs'

const children = new Set()
const reuse = '请复用已有服务，或回到原窗口按 Ctrl+C 退出后重试。'
let stopping = false
function stop(code) {
  if (stopping) return
  stopping = true
  process.exitCode = code
  for (const child of children) {
    if (!child.pid || child.exitCode !== null || child.signalCode) continue
    if (process.platform === 'win32') {
      spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' })
    } else child.kill('SIGTERM')
  }
}
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.once(signal, () => stop(0))

function free(port) {
  return new Promise((resolve, reject) => {
    const probe = createServer()
    probe.once('error', () => reject(Error(`端口 ${port} 不可用。${reuse}`)))
    probe.listen(Number(port), '127.0.0.1', () => probe.close(resolve))
  })
}

function checkVite() {
  for (const dir of ['apps/web/node_modules/.vite/lock', 'node_modules/.vite/lock']) {
    if (!existsSync(dir)) continue
    for (const file of readdirSync(dir).filter(name => name.endsWith('.json'))) {
      const record = JSON.parse(readFileSync(`${dir}/${file}`, 'utf8'))
      if (record.command !== 'dev' || !Number.isSafeInteger(record.pid) || record.pid <= 0) continue
      try { process.kill(record.pid, 0) }
      catch (error) { if (error.code === 'ESRCH') continue }
      throw Error(`Vite 已在运行。${reuse}`)
    }
  }
}

function run(name, args, env, service = false) {
  if (stopping) throw Error('已停止')
  const child = spawn(process.execPath, args, { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] })
  children.add(child)
  for (const stream of [child.stdout, child.stderr]) {
    createInterface({ input: stream }).on('line', line => {
      if (line.includes('--bypass-lock') || (service && line.includes('http://'))) return
      console.log(`[${name}] ${line}`)
    })
  }
  return new Promise((resolve, reject) => {
    child.once('error', () => reject(Error(`无法启动 ${name}`)))
    child.once('close', code => {
      children.delete(child)
      if (service || code !== 0) reject(Error(`${name} 已退出。${name === 'Web' ? reuse : '请检查上方提示。'}`))
      else resolve()
    })
  })
}

async function ready(api, web) {
  // 与 Playwright 启动窗口一致，允许冷启动时编译前端；每次请求不超过数据库连接超时。
  const deadline = Date.now() + 60_000
  let reason = '依赖尚未就绪'
  const get = url => fetch(url, { redirect: 'error', signal: AbortSignal.timeout(3000) })
  async function data(url) {
    const response = await get(url)
    const envelope = await response.json()
    if (!response.ok || !envelope.ok) throw Error('接口未就绪')
    return envelope.data
  }
  while (!stopping && Date.now() < deadline) {
    try {
      if ((await data(`${api}/api/health`)).status === 'ok' && (await get(`${web}/products`)).ok &&
          (await data(`${web}/api/v1/catalog-mode`)).enabled && Array.isArray((await data(`${web}/api/v1/products`)).items)) return
    } catch (error) {
      reason = error instanceof Error ? error.name : '请求失败'
    }
    await delay(500)
  }
  throw Error(`启动未就绪（${reason}），请检查数据库健康、Web 代理、目录开关和商品接口`)
}

async function main() {
  const config = load('development')
  if (process.env.NODE_ENV === 'production') throw Error('生产环境禁止本机模拟启动')
  if (process.argv.includes('--mock')) config.ENABLE_MALL_MOCK = '1'
  if (config.ENABLE_PRODUCT_CATALOG !== '1' || !config.PRODUCT_STORAGE_DIR?.trim()) throw Error('开发启动需要启用商品目录并配置私有存储')
  const { API_PORT, WEB_PORT, DB_PORT } = config
  if (new Set([API_PORT, WEB_PORT, DB_PORT]).size !== 3) throw Error('开发端口不能重复')
  await Promise.all([free(API_PORT), free(WEB_PORT)])
  checkVite()
  const db = database(config)
  if (!db.exists()) await free(DB_PORT)
  if (stopping) return
  console.log('[dev] 等待本机开发库')
  db.up()
  const env = { ...process.env, ...config }
  for (const project of ['packages/design-core', 'packages/contracts', 'apps/worker', 'apps/api']) {
    await run(project, ['node_modules/typescript/bin/tsc', '-p', project], env)
  }
  await run('迁移', ['tools/drizzle.mjs', 'migrate'], env)
  await run('目录', ['tools/import-catalog.cjs'], env)
  const api = `http://127.0.0.1:${API_PORT}`
  const web = `http://127.0.0.1:${WEB_PORT}`
  const running = Promise.race([run('API', ['apps/api/dist/main.js'], env, true),
    run('Web', ['tools/mode.cjs', 'development', 'web'], env, true)])
  await Promise.race([running, ready(api, web)])
  if (!stopping) console.log(`[dev] 就绪 ${web}/products  ${api}/api/health  Ctrl+C 停止应用，保留开发库`)
  await running
}
main().catch(error => {
  if (!stopping) {
    console.error('[dev]', error.message)
    stop(1)
  }
})
