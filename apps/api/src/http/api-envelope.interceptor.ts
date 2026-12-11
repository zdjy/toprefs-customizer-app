import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common'
import type { ApiSuccessEnvelope } from '@toprefs-customizer/contracts'
import { map, type Observable } from 'rxjs'
import { buildResponseMeta } from './response-meta'

/** 只依赖用到的响应能力，避免为设置追踪头引入额外类型依赖。 */
interface HttpResponseLike {
  setHeader(name: string, value: string): void
}

/**
 * 把控制器返回值包装为统一成功信封。
 * 失败不在此处理：抛出的异常由 ApiExceptionFilter 生成失败信封。
 */
@Injectable()
export class ApiEnvelopeInterceptor implements NestInterceptor<unknown, ApiSuccessEnvelope<unknown>> {
  intercept(context: ExecutionContext, next: CallHandler<unknown>): Observable<ApiSuccessEnvelope<unknown>> {
    const meta = buildResponseMeta()
    context.switchToHttp().getResponse<HttpResponseLike>().setHeader('x-request-id', meta.requestId)
    return next.handle().pipe(map(data => ({ ok: true, data, meta })))
  }
}
