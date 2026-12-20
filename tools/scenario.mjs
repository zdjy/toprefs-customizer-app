#!/usr/bin/env node
// 场景运行器：把隔离测试库、构建与测试命令串成可重复的一条命令。
// 用法：npm run test:integration -- app-health / npm run test:e2e -- app-health
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { mkdtempSync, rmSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'

import { load, ROOT } from './environment.cjs'
import { database } from './compose.mjs'

const mallScenarios = ["mall-mode","mall-session","mall-session-errors","mall-catalog","mall-variants","mall-product-errors"]
const productionScenarios = ['production-export', 'production-download']
const adminScenarios = ['admin-authorization', 'admin-access', 'product-draft', 'product-publish', 'product-availability', 'product-switch', 'trash-restore']
const catalogScenarios = [...adminScenarios, ...productionScenarios, 'my-designs', 'design-management','d10-session','product-catalog','product-context','design-save','design-reopen','design-tmart','design-preview','effect-export']
const SCENARIOS = new Set([...catalogScenarios, ...mallScenarios, 'app-health', 'text-output', 'editor-policy', 'editor-guest', 'control-records', 'operation-status', 'session-isolation', 'mall-login'])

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

function build(target) {
  run('npm', ['run', 'build', '--workspace', `@toprefs-customizer/${target}`])
}

function usage() {
  console.error('用法：node tools/scenario.mjs <integration|e2e> <场景名>')
  console.error(`可用场景：${[...SCENARIOS].join('、')}`)
}

const env = load('test')
Object.assign(process.env, env)

const [mode, scenario = 'app-health'] = process.argv.slice(2)

if ((mode !== 'integration' && mode !== 'e2e') || !SCENARIOS.has(scenario)) {
  usage()
  process.exit(2)
}

const catalog = catalogScenarios.includes(scenario)
process.env.ENABLE_PRODUCT_CATALOG = catalog ? '1' : '0'
const admin = adminScenarios.includes(scenario)
process.env.ENABLE_PRACTICE_ADMIN = admin ? '1' : '0'
process.env.ENABLE_MALL_MOCK = (admin || mallScenarios.includes(scenario) || scenario.startsWith('design-') || scenario === 'my-designs' || scenario === 'd10-session' || scenario === 'effect-export' || productionScenarios.includes(scenario)) ? '1' : '0'
const isControl = scenario === 'control-records' || scenario === 'operation-status'
const needsDatabase = scenario === 'app-health' || isControl || catalog || mallScenarios.includes(scenario)
let failure = null
let started = false
let db
let controlDir
try {
  if (needsDatabase) {
    db = database(env)
    if (db.exists()) throw new Error('测试库已存在，请换独立项目名和端口或先确认原库归属')
    db.up()
    started = true
    if (scenario === 'operation-status') {
      controlDir = mkdtempSync(path.join(tmpdir(), 'control-e2e-'))
      process.env.CONTROL_CHECK_DIR = controlDir
    }
    // 数据库场景先应用版本化迁移；纯文字文件生成不连接或修改业务库。
    run('node', ['tools/drizzle.mjs', 'migrate', '--test'])
  }
  build('design-core')
  build('contracts')
  build('worker')
  build('api')
  if (catalog) {
    controlDir = mkdtempSync(path.join(tmpdir(), 'catalog-test-'))
    process.env.PRODUCT_STORAGE_DIR = controlDir
    const args = ['tools/import-catalog.cjs', '--test']
    if (admin || scenario === 'design-tmart' || scenario === 'effect-export' || productionScenarios.includes(scenario)) args.push('--product-template=6')
    run('node', args)
    run('node', args)
  }
  if (admin && scenario !== 'admin-authorization') run('node', ['tools/practice-owner.cjs', '101', '--confirm'])
  if (mode === 'integration') {
    const integrationCase = scenario === 'design-management' ? 'design-save' : scenario
    run('npx', ['--no-install', 'vitest', 'run', '--root', 'apps/api', `test/integration/${integrationCase}.integration.test.ts`])
  } else {
    build('web')
    // The recovery tests deliberately delist a product shared by the other save cases.
    const cases = scenario === 'd10-session' ? ['tests/e2e/design-reopen.spec.ts'] : scenario === 'design-save'
      ? ['--workers=1', 'tests/e2e/design-save.spec.ts', 'tests/e2e/design-save-retry.spec.ts', 'tests/e2e/design-save-recovery.spec.ts']
      : [`tests/e2e/${scenario}.spec.ts`]
    run('npx', ['--no-install', 'playwright', 'test', ...cases])
  }
} catch (error) {
  failure = error
} finally {
  try {
    if (started) db.remove()
    if (controlDir) rmSync(controlDir, { recursive: true, force: true })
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
