#!/usr/bin/env node
// 场景运行器：把隔离测试库、构建与测试命令串成可重复的一条命令。
// 用法：npm run test:integration -- app-health / npm run test:e2e -- app-health
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'

const ROOT = path.resolve(import.meta.dirname, '..')
const COMPOSE_FILE = path.join(ROOT, 'infra', 'compose.yml')

const SCENARIOS = new Set(['app-health', 'text-output'])

function loadDotEnv() {
  const envPath = path.join(ROOT, '.env')
  if (!existsSync(envPath)) {
    return
  }
  for (const line of readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) {
      continue
    }
    const separator = trimmed.indexOf('=')
    if (separator <= 0) {
      continue
    }
    const key = trimmed.slice(0, separator).trim()
    const value = trimmed.slice(separator + 1).trim()
    if (process.env[key] === undefined) {
      process.env[key] = value
    }
  }
}

function readNumber(key, fallback) {
  const raw = process.env[key]
  const value = raw === undefined || raw === '' ? fallback : Number(raw)
  if (!Number.isInteger(value) || value < 1 || value > 65535) {
    throw new Error(`${key} 必须是 1-65535 之间的整数端口`)
  }
  return value
}

function withDefaults() {
  process.env.API_PORT ??= '3210'
  process.env.WEB_PORT ??= '5183'
  process.env.API_DEGRADED_PORT ??= '3211'
  process.env.WEB_DEGRADED_PORT ??= '5184'
  process.env.TEST_DB_PORT ??= '55433'
  process.env.TEST_DB_NAME ??= 'customizer_test'
  process.env.DB_HOST ??= '127.0.0.1'
  process.env.DB_USER ??= 'customizer'
  process.env.DB_PASSWORD ??= 'customizer_local_dev'
  for (const key of ['API_PORT', 'WEB_PORT', 'API_DEGRADED_PORT', 'WEB_DEGRADED_PORT', 'TEST_DB_PORT']) {
    readNumber(key, Number(process.env[key]))
  }
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: ROOT,
    env: process.env,
    stdio: 'inherit',
    shell: process.platform === 'win32',
    ...options,
  })
  if (result.error) {
    throw result.error
  }
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(' ')} 失败（退出码 ${result.status}）`)
  }
}

function compose(args) {
  run('docker', ['compose', '-f', COMPOSE_FILE, ...args])
}

function startTestDatabase() {
  compose(['up', '-d', '--wait', 'db-test'])
}

function stopTestDatabase() {
  compose(['rm', '-sf', 'db-test'])
}

function build(target) {
  run('npm', ['run', 'build', '--workspace', `@toprefs-customizer/${target}`])
}

function usage() {
  console.error('用法：node tools/scenario.mjs <integration|e2e> <场景名>')
  console.error(`可用场景：${[...SCENARIOS].join('、')}`)
}

loadDotEnv()
withDefaults()

const [mode, scenario = 'app-health'] = process.argv.slice(2)

if ((mode !== 'integration' && mode !== 'e2e') || !SCENARIOS.has(scenario)) {
  usage()
  process.exit(2)
}

const needsDatabase = scenario === 'app-health'
if (needsDatabase && spawnSync('docker', ['info'], { stdio: 'ignore' }).status !== 0) {
  console.error('Docker 引擎不可用；本机隔离测试库需要 Docker Desktop 正在运行。')
  process.exit(1)
}

let failure = null
try {
  if (needsDatabase) {
    startTestDatabase()
    // 数据库场景先应用版本化迁移；纯文字文件生成不连接或修改业务库。
    run('node', ['tools/drizzle.mjs', 'migrate', '--test'])
  }
  build('design-core')
  build('contracts')
  build('worker')
  build('api')
  if (mode === 'integration') {
    run('npx', ['--no-install', 'vitest', 'run', '--root', 'apps/api', `test/integration/${scenario}.integration.test.ts`])
  } else {
    build('web')
    run('npx', ['--no-install', 'playwright', 'test', `tests/e2e/${scenario}.spec.ts`])
  }
} catch (error) {
  failure = error
} finally {
  try {
    if (needsDatabase) stopTestDatabase()
  } catch (error) {
    console.error(`测试库清理失败：${error instanceof Error ? error.message : String(error)}`)
    failure ??= error
  }
}

if (failure) {
  console.error(`场景 ${mode}/${scenario} 失败：${failure instanceof Error ? failure.message : String(failure)}`)
  process.exit(1)
}
console.log(`场景 ${mode}/${scenario} 通过`)
