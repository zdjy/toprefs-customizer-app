import { describe, expect, it } from 'vitest'
import { describeHttpError, mapHttpStatusToErrorCode, resolveHttpStatus } from '../../src/http/error-response'
import { HttpException } from '@nestjs/common'

describe('mapHttpStatusToErrorCode', () => {
  it('把常见客户端错误映射到已登记错误码', () => {
    expect(mapHttpStatusToErrorCode(400)).toBe('invalid_request')
    expect(mapHttpStatusToErrorCode(422)).toBe('invalid_request')
    expect(mapHttpStatusToErrorCode(401)).toBe('unauthorized')
    expect(mapHttpStatusToErrorCode(403)).toBe('forbidden')
    expect(mapHttpStatusToErrorCode(404)).toBe('not_found')
    expect(mapHttpStatusToErrorCode(409)).toBe('conflict')
  })

  it('服务端错误统一收敛到 internal_error', () => {
    expect(mapHttpStatusToErrorCode(500)).toBe('internal_error')
    expect(mapHttpStatusToErrorCode(503)).toBe('internal_error')
    expect(mapHttpStatusToErrorCode(418)).toBe('invalid_request')
  })
})

describe('describeHttpError', () => {
  it('返回安全提示且不含原始异常内容', () => {
    const body = describeHttpError(500)
    expect(body.code).toBe('internal_error')
    expect(body.message).not.toMatch(/SQL|stack|password|ECONNREFUSED/i)
  })
})

describe('resolveHttpStatus', () => {
  it('读取 HttpException 状态，其余按 500 处理', () => {
    expect(resolveHttpStatus(new HttpException('nope', 404))).toBe(404)
    expect(resolveHttpStatus(new Error('boom'))).toBe(500)
    expect(resolveHttpStatus('boom')).toBe(500)
  })
})
