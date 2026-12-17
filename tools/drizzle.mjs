import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { load, ROOT } from './environment.cjs'
import { database } from './compose.mjs'

const [command, option] = process.argv.slice(2)
try {
  if (!['generate', 'migrate', 'studio'].includes(command) || (option && option !== '--test')) {
    throw Error('用法：node tools/drizzle.mjs <generate|migrate|studio> [--test]')
  }
  const env = load(option === '--test' ? 'test' : 'development')
  if (command !== 'generate') database(env).verify()
  const result = spawnSync('npx', ['--no-install', 'drizzle-kit', command], {
    cwd: path.join(ROOT, 'apps/api'), env: { ...process.env, ...env },
    stdio: command === 'migrate' ? 'pipe' : 'inherit', shell: process.platform === 'win32',
  })
  if (result.status !== 0) throw Error(`drizzle-kit ${command} 失败，请核对本机库、连接配置及迁移记录`)
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
