import { describe, expect, it } from 'vitest'
import { buildDatabaseUrl, loadApiSettings } from '../../src/config/env'

describe('buildDatabaseUrl', () => {
  it('由离散连接变量推导本机默认连接串', () => {
    expect(buildDatabaseUrl({})).toBe(
      'postgresql://customizer:customizer_local_dev@127.0.0.1:55432/customizer?schema=public',
    )
  })

  it('保留显式 DATABASE_URL 优先', () => {
    const explicit = 'postgresql://elsewhere:secret@db.internal:5432/prod?schema=public'
    expect(buildDatabaseUrl({ DATABASE_URL: explicit, DB_HOST: 'ignored' })).toBe(explicit)
  })

  it('对用户名与口令做 URL 编码，避免特殊字符破坏连接串', () => {
    const url = buildDatabaseUrl({ DB_USER: 'a b', DB_PASSWORD: 'p@ss:word', DB_NAME: 'customizer_test' })
    expect(url).toBe('postgresql://a%20b:p%40ss%3Aword@127.0.0.1:55432/customizer_test?schema=public')
  })

  it('非法端口直接报错而不是静默回退', () => {
    expect(() => buildDatabaseUrl({ DB_PORT: 'abc' })).toThrow('DB_PORT')
    expect(() => buildDatabaseUrl({ DB_PORT: '70000' })).toThrow('DB_PORT')
  })
})

describe('loadApiSettings', () => {
  it('同时提供容器连接参数与连接串，供 node-postgres 与迁移工具共用', () => {
    const settings = loadApiSettings({ API_PORT: '3210', DB_PORT: '55433', DB_NAME: 'customizer_test' })
    expect(settings.port).toBe(3210)
    expect(settings.database.port).toBe(55433)
    expect(settings.database.name).toBe('customizer_test')
    expect(settings.databaseUrl).toContain('127.0.0.1:55433/customizer_test')
  })
})
