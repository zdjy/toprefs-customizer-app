import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { createServer } from 'node:net'
import path from 'node:path'

/** 从当前工作目录向上寻找工程根，避免依赖测试运行器的模块路径假设。 */
function findRepositoryRoot(): string {
  let current = process.cwd()
  for (let depth = 0; depth < 8; depth += 1) {
    const packagePath = path.join(current, 'package.json')
    if (existsSync(packagePath)) {
      const manifest = JSON.parse(readFileSync(packagePath, 'utf8')) as { name?: unknown }
      if (manifest.name === 'toprefs-customizer-app') {
        return current
      }
    }
    const parent = path.dirname(current)
    if (parent === current) {
      break
    }
    current = parent
  }
  throw new Error('未找到业务工程根目录；请通过 npm run test:integration 运行')
}

const ROOT = findRepositoryRoot()
const API_ENTRY = path.join(ROOT, 'apps', 'api', 'dist', 'main.js')

export interface RunningApi {
  baseUrl: string
  output: string[]
  stop: () => Promise<void>
}

/** 申请一个当前空闲的本机端口，避免测试与开发服务抢固定端口。 */
export async function reserveFreePort(): Promise<number> {
  const server = createServer()
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => resolve())
  })
  const address = server.address()
  server.close()
  await new Promise<void>(resolve => server.once('close', () => resolve()))
  if (address === null || typeof address === 'string') {
    throw new Error('无法分配测试端口')
  }
  return address.port
}

function waitForExit(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) {
    return Promise.resolve()
  }
  return new Promise<void>(resolve => child.once('exit', () => resolve()))
}

/** 启动编译后的真实 API 进程；测试不通过源码转译绕过装饰器元数据。 */
export async function startApi(env: Record<string, string>): Promise<RunningApi> {
  const output: string[] = []
  const child = spawn(process.execPath, [API_ENTRY], {
    cwd: ROOT,
    env: { ...process.env, NODE_ENV: 'test', ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  child.stdout?.on('data', chunk => output.push(String(chunk)))
  child.stderr?.on('data', chunk => output.push(String(chunk)))

  const baseUrl = `http://127.0.0.1:${env.API_PORT}`
  await waitUntilReady(baseUrl, child, output)

  return {
    baseUrl,
    output,
    stop: async () => {
      child.kill()
      await waitForExit(child)
    },
  }
}

async function waitUntilReady(baseUrl: string, child: ChildProcess, output: string[]): Promise<void> {
  const deadline = Date.now() + 20_000
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`API 进程提前退出（退出码 ${child.exitCode}）：${output.join('')}`)
    }
    try {
      const response = await fetch(`${baseUrl}/api/health`)
      if (response.status === 200) {
        return
      }
    } catch {
      // 端口尚未监听，继续等待。
    }
    await new Promise(resolve => setTimeout(resolve, 200))
  }
  throw new Error(`API 未在 20 秒内就绪：${output.join('')}`)
}

export interface RawResponse {
  status: number
  rawText: string
  requestIdHeader: string | null
}

export async function callApi(baseUrl: string, pathname: string): Promise<RawResponse> {
  const response = await fetch(`${baseUrl}${pathname}`, { headers: { Accept: 'application/json' } })
  return {
    status: response.status,
    rawText: await response.text(),
    requestIdHeader: response.headers.get('x-request-id'),
  }
}

export async function readHealth(baseUrl: string): Promise<RawResponse & { body: unknown }> {
  const result = await callApi(baseUrl, '/api/health')
  return { ...result, body: JSON.parse(result.rawText) as unknown }
}
