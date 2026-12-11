#!/usr/bin/env node
// Drizzle 迁移入口：加载本机环境变量后，在 apps/api 下运行 drizzle-kit。
// 用法：node tools/drizzle.mjs <generate|migrate|push|studio> [--test]
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'

const ROOT = path.resolve(import.meta.dirname, '..')
const API_DIR = path.join(ROOT, 'apps', 'api')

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

/** 测试库与开发库共用同一套推导规则，只是覆盖端口与库名。 */
function useTestDatabase() {
  process.env.DB_PORT = process.env.TEST_DB_PORT ?? '55433'
  process.env.DB_NAME = process.env.TEST_DB_NAME ?? 'customizer_test'
  delete process.env.DATABASE_URL
}

loadDotEnv()

const args = process.argv.slice(2)
const command = args.find(arg => !arg.startsWith('--'))
const useTest = args.includes('--test')

if (!command || !['generate', 'migrate', 'push', 'studio'].includes(command)) {
  console.error('用法：node tools/drizzle.mjs <generate|migrate|push|studio> [--test]')
  process.exit(2)
}

if (useTest) {
  useTestDatabase()
}

const result = spawnSync('npx', ['--no-install', 'drizzle-kit', command], {
  cwd: API_DIR,
  env: process.env,
  stdio: 'inherit',
  shell: process.platform === 'win32',
})

if (result.error) {
  console.error(`无法执行 drizzle-kit：${result.error.message}`)
  process.exit(1)
}
process.exit(result.status ?? 1)
