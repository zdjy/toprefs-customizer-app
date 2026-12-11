import { afterAll, describe, expect, it } from 'vitest'
import { Client } from 'pg'
import type { ApiErrorEnvelope, ApiSuccessEnvelope } from '@toprefs-customizer/contracts'
import { callApi, readHealth, reserveFreePort, startApi, type RunningApi } from './support/api-process'

const testDatabase = {
  host: process.env.DB_HOST ?? '127.0.0.1',
  port: Number(process.env.TEST_DB_PORT ?? '55433'),
  database: process.env.TEST_DB_NAME ?? 'customizer_test',
  user: process.env.DB_USER ?? 'customizer',
  password: process.env.DB_PASSWORD ?? 'customizer_local_dev',
}

const startedApis: RunningApi[] = []

afterAll(async () => {
  await Promise.all(startedApis.map(api => api.stop()))
})

function expectNoLeak(rawText: string): void {
  expect(rawText).not.toContain(testDatabase.password)
  expect(rawText).not.toContain('password')
  expect(rawText).not.toContain('127.0.0.1')
  expect(rawText).not.toContain('ECONNREFUSED')
  expect(rawText).not.toMatch(/[A-Za-z]:\\/)
}

describe('app-health / 数据库可用', () => {
  it('接口读取真实测试库并返回统一成功信封', async () => {
    const port = await reserveFreePort()
    const api = await startApi({
      API_PORT: String(port),
      DB_HOST: testDatabase.host,
      DB_PORT: String(testDatabase.port),
      DB_NAME: testDatabase.database,
      DB_USER: testDatabase.user,
      DB_PASSWORD: testDatabase.password,
    })
    startedApis.push(api)

    const response = await readHealth(api.baseUrl)
    expect(response.status).toBe(200)
    expectNoLeak(response.rawText)

    const envelope = response.body as ApiSuccessEnvelope<{
      status: string
      checkedAt: string
      database: { status: string; latencyMs: number | null; version: string | null }
    }>
    expect(envelope.ok).toBe(true)
    expect(envelope.data.status).toBe('ok')
    expect(envelope.data.database.status).toBe('ok')
    expect(envelope.data.database.version).toBe('18')
    expect(envelope.data.database.latencyMs).toBeTypeOf('number')
    expect(envelope.data.database.latencyMs).toBeGreaterThanOrEqual(0)
    expect(Number.isNaN(Date.parse(envelope.data.checkedAt))).toBe(false)
    expect(envelope.meta.requestId).toMatch(/^r-[0-9a-f-]{36}$/)
    expect(Number.isNaN(Date.parse(envelope.meta.serverTime))).toBe(false)
    expect(response.requestIdHeader).toBe(envelope.meta.requestId)

    // 直接连同一个测试库，确认接口展示的版本来自该库而不是固定值。
    const client = new Client(testDatabase)
    await client.connect()
    try {
      const versionResult = await client.query<{ version_num: string; name: string }>(
        "select current_setting('server_version_num') as version_num, current_database() as name",
      )
      const row = versionResult.rows[0]
      expect(row?.name).toBe(testDatabase.database)
      expect(String(Math.floor(Number(row?.version_num) / 10000))).toBe(envelope.data.database.version)
    } finally {
      await client.end()
    }
  })
})

describe('app-health / 数据库不可用', () => {
  it('进程仍可运行，报告降级且不泄漏连接细节', async () => {
    const closedPort = await reserveFreePort()
    const port = await reserveFreePort()
    const api = await startApi({
      API_PORT: String(port),
      DB_HOST: testDatabase.host,
      DB_PORT: String(closedPort),
      DB_NAME: testDatabase.database,
      DB_USER: testDatabase.user,
      DB_PASSWORD: testDatabase.password,
    })
    startedApis.push(api)

    const first = await readHealth(api.baseUrl)
    expect(first.status).toBe(200)
    const envelope = first.body as ApiSuccessEnvelope<{
      status: string
      database: { status: string; latencyMs: number | null; version: string | null }
    }>
    expect(envelope.ok).toBe(true)
    expect(envelope.data.status).toBe('degraded')
    expect(envelope.data.database).toEqual({ status: 'unavailable', latencyMs: null, version: null })
    expectNoLeak(first.rawText)
    expect(first.rawText).not.toContain(String(closedPort))

    // 重复检查仍是同一真实结论，不会因为首次失败就缓存成功状态。
    const second = await readHealth(api.baseUrl)
    expect(second.body).toMatchObject({
      ok: true,
      data: { status: 'degraded', database: { status: 'unavailable', latencyMs: null, version: null } },
    })
  })
})

describe('app-health / 统一失败信封', () => {
  it('未知路由返回 404 与安全错误体', async () => {
    const port = await reserveFreePort()
    const api = await startApi({
      API_PORT: String(port),
      DB_HOST: testDatabase.host,
      DB_PORT: String(testDatabase.port),
      DB_NAME: testDatabase.database,
      DB_USER: testDatabase.user,
      DB_PASSWORD: testDatabase.password,
    })
    startedApis.push(api)

    const response = await callApi(api.baseUrl, '/api/not-a-real-route')
    expect(response.status).toBe(404)
    expectNoLeak(response.rawText)

    const envelope = JSON.parse(response.rawText) as ApiErrorEnvelope
    expect(envelope.ok).toBe(false)
    expect(envelope.error.code).toBe('not_found')
    expect(envelope.error.message).not.toContain('Cannot GET')
    expect(envelope.meta.requestId).toMatch(/^r-[0-9a-f-]{36}$/)
    expect(response.requestIdHeader).toBe(envelope.meta.requestId)
  })
})
