import { HttpException } from '@nestjs/common'
import type { ApiErrorCode } from '@toprefs-customizer/contracts'

interface ErrorDescriptor {
  code: ApiErrorCode
  message: string
}

const CLIENT_ERROR_MESSAGES: Record<ApiErrorCode, string> = {
  invalid_request: '请求参数不合法，请检查后重试',
  unauthorized: '未认证或登录已过期，请重新登录',
  forbidden: '没有执行该操作的权限',
  not_found: '请求的资源不存在',
  conflict: '请求与当前状态冲突，请刷新后重试',
  internal_error: '服务暂时不可用，请稍后重试',
}

/**
 * 把 HTTP 状态映射为对外的安全错误提示。
 * 不转发框架或数据库原始消息，避免把路由、连接或 SQL 细节泄露给客户端。
 */
export function describeHttpError(status: number): ErrorDescriptor {
  const code = mapHttpStatusToErrorCode(status)
  return { code, message: CLIENT_ERROR_MESSAGES[code] }
}

export function mapHttpStatusToErrorCode(status: number): ApiErrorCode {
  switch (status) {
    case 400:
    case 422:
      return 'invalid_request'
    case 401:
      return 'unauthorized'
    case 403:
      return 'forbidden'
    case 404:
      return 'not_found'
    case 409:
      return 'conflict'
    default:
      return status >= 500 ? 'internal_error' : 'invalid_request'
  }
}

/** 只暴露 HTTP 状态；非 HttpException 视为 500，不读取其 message。 */
export function resolveHttpStatus(exception: unknown): number {
  return exception instanceof HttpException ? exception.getStatus() : 500
}
