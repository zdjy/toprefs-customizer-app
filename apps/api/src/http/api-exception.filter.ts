import { ArgumentsHost, Catch, HttpException, Logger, type ExceptionFilter } from '@nestjs/common'
import type { ApiErrorEnvelope } from '@toprefs-customizer/contracts'
import { describeHttpError, resolveHttpStatus } from './error-response'
import { DraftConflict, DraftError } from '../admin/draft-input'
import { TextCheckError } from '../text-check/text-check.error'
import { buildResponseMeta } from './response-meta'

/** 只依赖用到的响应能力，避免为一个过滤器引入额外类型依赖。 */
interface HttpResponseLike {
  status(code: number): { json(body: ApiErrorEnvelope): void }
  setHeader(name: string, value: string): void
}

/**
 * 统一失败信封。4xx 使用既定安全提示，5xx 只记录异常类型名，不把堆栈或原始错误写给客户端。
 */
@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(ApiExceptionFilter.name)

  catch(exception: unknown, host: ArgumentsHost): void {
    const status = resolveHttpStatus(exception)
    const meta = buildResponseMeta()
    const body: ApiErrorEnvelope = {
      ok: false,
      error: exception instanceof DraftConflict
        ? { code: 'conflict', message: '其他窗口已保存更新', details: { reason: 'revision_conflict', currentRevision: exception.currentRevision } }
        : exception instanceof DraftError
          ? { code: 'invalid_request', message: exception.safeMessage, details: { reason: exception.field } }
          : exception instanceof TextCheckError
        ? { code: 'invalid_request', message: exception.safeMessage, details: { reason: exception.reason } }
        : exception instanceof HttpException && status === 503 && exception.message === 'product_image_missing'
          ? { code: 'internal_error', message: '商品底图缺失或损坏，请联系管理员恢复原图', details: { reason: 'product_image_missing' } }
        : exception instanceof HttpException && status === 409 && exception.message === '请升级客户端'
          ? { code: 'conflict', message: '请升级客户端后再打开商品或设计', details: { reason: 'client_upgrade_required' } }
          : exception instanceof HttpException && status === 409 && ['revision_conflict', 'design_limit'].includes(exception.message)
            ? { code: 'conflict', message: exception.message === 'revision_conflict' ? '其他窗口已保存更新' : '设计份数已满', details: { reason: exception.message } }
            : describeHttpError(status),
      meta,
    }

    if (status >= 500) {
      this.logger.error(`未处理的服务端异常：${describeExceptionForLog(exception)}`)
    }

    const response = host.switchToHttp().getResponse<HttpResponseLike>()
    response.setHeader('Cache-Control', 'no-store')
    response.setHeader('x-request-id', meta.requestId)
    response.status(status).json(body)
  }
}

function describeExceptionForLog(exception: unknown): string {
  if (exception instanceof HttpException) {
    return `HttpException(${exception.getStatus()})`
  }
  return exception instanceof Error ? exception.name : 'unknown_error'
}
