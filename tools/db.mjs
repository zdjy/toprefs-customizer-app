#!/usr/bin/env node
// 本机隔离数据库的启停入口。只操作 infra/compose.yml 中的服务，不触碰其他容器或项目数据。
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import process from 'node:process'

const ROOT = path.resolve(import.meta.dirname, '..')
const COMPOSE_FILE = path.join(ROOT, 'infra', 'compose.yml')
const SERVICES = ['db', 'db-test']

function compose(args, capture = false) {
  const result = spawnSync('docker', ['compose', '-f', COMPOSE_FILE, ...args], {
    cwd: ROOT,
    env: process.env,
    encoding: 'utf8',
    stdio: capture ? 'pipe' : 'inherit',
  })
  if (result.error) {
    throw new Error(`无法执行 docker compose：${result.error.message}`)
  }
  if (result.status !== 0) {
    throw new Error(`docker compose ${args.join(' ')} 失败（退出码 ${result.status}）`)
  }
  return result.stdout ?? ''
}

function usage() {
  console.error('用法：node tools/db.mjs <up|down|status> [db|db-test]')
}

const [action, target] = process.argv.slice(2)
const selected = target === undefined ? SERVICES : SERVICES.filter(service => service === target)

if (selected.length === 0) {
  usage()
  process.exit(2)
}

try {
  if (action === 'up') {
    compose(['up', '-d', '--wait', ...selected])
    console.log(`数据库已就绪：${selected.join('、')}`)
  } else if (action === 'down') {
    compose(['rm', '-sf', ...selected])
    console.log(`数据库已移除：${selected.join('、')}`)
  } else if (action === 'status') {
    const output = compose(['ps', ...selected], true)
    process.stdout.write(output)
  } else {
    usage()
    process.exit(2)
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error))
  process.exit(1)
}
