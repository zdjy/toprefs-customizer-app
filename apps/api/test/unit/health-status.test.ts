import { describe, expect, it } from 'vitest'
import {
  buildDegradedReport,
  buildHealthyReport,
  describeDatabaseFailure,
  UnreadableServerVersionError,
} from '../../src/health/health-status'

describe('buildHealthyReport', () => {
  it('把数据库版本与耗时写入受控字段', () => {
    const checkedAt = new Date('2026-12-11T08:00:00.000Z')
    const report = buildHealthyReport('18', 7, checkedAt)
    expect(report).toEqual({
      status: 'ok',
      checkedAt: '2026-12-11T08:00:00.000Z',
      database: { status: 'ok', latencyMs: 7, version: '18' },
    })
  })
})

describe('buildDegradedReport', () => {
  it('不可用时不给延迟与版本赋猜测值', () => {
    const checkedAt = new Date('2026-12-11T08:00:00.000Z')
    const report = buildDegradedReport(checkedAt)
    expect(report).toEqual({
      status: 'degraded',
      checkedAt: '2026-12-11T08:00:00.000Z',
      database: { status: 'unavailable', latencyMs: null, version: null },
    })
  })
})

describe('describeDatabaseFailure', () => {
  it('保留数据库错误码', () => {
    expect(describeDatabaseFailure({ code: 'ECONNREFUSED' })).toBe('ECONNREFUSED')
    expect(describeDatabaseFailure(new UnreadableServerVersionError())).toBe('server_version_unreadable')
  })

  it('不把非安全内容写进原因码', () => {
    expect(describeDatabaseFailure({ code: 'password=secret host=db' })).toBe('unexpected_database_error')
    expect(describeDatabaseFailure(new Error('connect ECONNREFUSED 127.0.0.1:55432'))).toBe(
      'unexpected_database_error',
    )
    expect(describeDatabaseFailure(undefined)).toBe('unexpected_database_error')
    expect(describeDatabaseFailure('boom')).toBe('unexpected_database_error')
  })
})
