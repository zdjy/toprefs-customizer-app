import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { Pool } from 'pg'
import { loadApiSettings } from '../../src/config/env'
import { operations, records, targets } from '../../src/database/schema'
import { mkdtemp, rename, rm, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { reserveFreePort, startApi, type RunningApi } from './support/api-process'

const route = '/api/v1/technical/control-records'
let api: RunningApi
let dir: string
async function boot(enabled = true) {
  return startApi({
    API_PORT: String(await reserveFreePort()), ENABLE_TECHNICAL_CHECKS: enabled ? '1' : '0',
    CONTROL_CHECK_DIR: dir, DB_NAME: 'customizer_test', DB_PORT: process.env.TEST_DB_PORT ?? '55433',
  })
}
beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'control-'))
  api = await boot()
})
afterAll(async () => {
  await api?.stop()
  if (dir) await rm(dir, { recursive: true, force: true })
})
function post(body: unknown, server = api) {
  return fetch(server.baseUrl + route, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  })
}
test('拒绝无操作号的请求及伪造主体', async () => {
  for (const body of [{}, { operationId: randomUUID(), action: 'grant', actor: 'foreign' }]) {
    const response = await post(body)
    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ ok: false, error: { code: 'invalid_request', message: expect.any(String) }, meta: expect.objectContaining({ requestId: response.headers.get('x-request-id') }) })
  }
})

function sample() {
  return { operationId: randomUUID(), targetId: randomUUID(), action: 'grant', expectedVersion: 0 }
}
async function check(id: string, status: string) {
  const response = await fetch(`${api.baseUrl}${route}/${id}`)
  expect(response.headers.get('cache-control')).toBe('no-store')
  expect(await response.json()).toEqual({ ok: true, data: { operationId: id, status },
    meta: { requestId: response.headers.get('x-request-id'), serverTime: expect.any(String) } })
}
test('技术检查关闭时，读写均返回 404 且不留下操作', async () => {
  const disabled = await boot(false)
  const input = sample()
  try {
    const responses = [
      await post(input, disabled),
      await fetch(`${disabled.baseUrl}${route}/${input.operationId}`),
    ]
    for (const response of responses) {
      expect(response.status).toBe(404)
      expect(await response.json()).toEqual({
        ok: false,
        error: { code: 'not_found', message: expect.any(String) },
        meta: { requestId: response.headers.get('x-request-id'), serverTime: expect.any(String) },
      })
    }
    expect((await fetch(`${api.baseUrl}${route}/${input.operationId}`)).status).toBe(404)
  } finally {
    await disabled.stop()
  }
}, 25000)

test('并发重复、同号异参、过期修订与撤权', async () => {
  const input = sample()
  const results = await Promise.all([post(input), post(input)])
  for (const result of results) expect(result.status).toBe(200)
  await check(input.operationId, 'succeeded')
  expect((await post({ ...input, action: 'revoke' })).status).toBe(409)
  const stale = { ...input, operationId: randomUUID() }
  await post(stale)
  await check(stale.operationId, 'failed')
  const revoke = { ...stale, operationId: randomUUID(), action: 'revoke', expectedVersion: 1 }
  await post(revoke)
  await check(revoke.operationId, 'succeeded')
})
test('断开存储和外部确认损坏不能假报成功', async () => {
  const input = sample()
  await rename(dir, dir + '-offline')
  try {
    await post(input)
    await check(input.operationId, 'unknown')
  } finally {
    await rename(dir + '-offline', dir)
  }
  await check(input.operationId, 'unknown')
  await post(input)
  await check(input.operationId, 'succeeded')
  const file = path.join(dir, input.operationId + '.confirmation')
  const original = await readFile(file)
  await writeFile(file, 'incomplete')
  await check(input.operationId, 'unknown')
  await writeFile(file, original)
  await check(input.operationId, 'succeeded')
})

// 只在测试子进程的外部存储边界中断，API 不提供故障开关。
const interruptWriter = `
  const { loadApiSettings } = require('./config/env')
  const { DatabaseService } = require('./database/database.service')
  const { CheckDirectory } = require('./control/control.store')
  const { ControlService } = require('./control/control.service')
  const [point, directory, input] = process.argv.slice(1)
  class InterruptedDirectory extends CheckDirectory {
    async write(row, stage) {
      if (stage === 'confirmation' && point === 'afterCommit') process.exit(73)
      await super.write(row, stage)
      if (stage === point) process.exit(73)
    }
  }
  const service = new ControlService(new DatabaseService(loadApiSettings()))
  service.submit(JSON.parse(input), new InterruptedDirectory(directory)).then(() => process.exit(1))
`

for (const action of ['grant', 'revoke'] as const) {
  test.each(['intent', 'afterCommit', 'confirmation'])(`${action} 在 %s 中断后保持关闭，同号恢复只记一次`, async point => {
    const initial = sample()
    if (action === 'revoke') {
      await post(initial)
      await check(initial.operationId, 'succeeded')
    }
    const input = { ...initial, action, operationId: randomUUID(), expectedVersion: action === 'grant' ? 0 : 1 }
    const env = { ...process.env, DB_HOST: '127.0.0.1', DB_NAME: 'customizer_test', DB_PORT: process.env.TEST_DB_PORT ?? '55433' }
    const settings = loadApiSettings(env).database
    const pool = new Pool({ ...settings, database: settings.name })
    const db = drizzle(pool)
    const readTarget = () => db.select().from(targets).where(eq(targets.targetId, input.targetId))
    const readAudit = () => db.select({ applied: records.applied }).from(records)
      .innerJoin(operations, eq(records.operation, operations.id)).where(eq(operations.operationId, input.operationId))
    try {
      if (action === 'revoke') expect((await readTarget())[0].allowed).toBe(true)
      const child = spawnSync(process.execPath, ['-e', interruptWriter, point, dir, JSON.stringify(input)], {
        cwd: path.resolve(__dirname, '../../dist'), env, timeout: 10000,
      })
      expect(child.status).toBe(73)
      await check(input.operationId, 'unknown')
      expect((await readTarget())[0]).toMatchObject({
        pending: input.operationId, allowed: false,
        version: input.expectedVersion + (point === 'intent' ? 0 : 1),
      })
      expect(await readAudit()).toEqual(point === 'intent' ? [] : [{ applied: true }])
      // 使用中断后的当前版本，确保拒绝原因是原操作仍占位，而非版本过期。
      const [reserved] = await readTarget()
      const competing = {
        ...input,
        operationId: randomUUID(),
        expectedVersion: reserved.version,
        action: 'grant',
      }
      const rejected = await post(competing)
      expect(rejected.status).toBe(200)
      expect(await rejected.json()).toEqual({
        ok: true,
        data: { operationId: competing.operationId, status: 'failed' },
        meta: { requestId: rejected.headers.get('x-request-id'), serverTime: expect.any(String) },
      })
      await check(competing.operationId, 'failed')
      expect(await readTarget()).toEqual([reserved])
      const competingAudit = await db.select({ applied: records.applied }).from(records)
        .innerJoin(operations, eq(records.operation, operations.id))
        .where(eq(operations.operationId, competing.operationId))
      expect(competingAudit).toEqual([{ applied: false }])
      for (const stage of ['intent', 'confirmation']) {
        await expect(readFile(path.join(dir, `${competing.operationId}.${stage}`))).rejects.toMatchObject({ code: 'ENOENT' })
      }
      await Promise.all([post(input), post(input)])
      await check(input.operationId, 'succeeded')
      expect((await readTarget())[0]).toMatchObject({ pending: null, allowed: action === 'grant', version: input.expectedVersion + 1 })
      expect(await readAudit()).toEqual([{ applied: true }])
    } finally {
      await pool.end()
    }
  }, 20000)
}
