/**
 * 前后端统一响应体契约。
 *
 * 约定：保留真实 HTTP 状态码（4xx/5xx 表达失败），响应体统一为
 * `{ ok: true, data, meta }` 或 `{ ok: false, error, meta }`。
 * 用 HTTP 状态码表达失败，便于代理、监控与浏览器调试；信封只补充业务语义与追踪信息。
 */

/** 每次响应的追踪元信息；不放入客户端可推断的敏感内容。 */
export interface ApiMeta {
  /** 本次请求的追踪号，与服务端日志对应。 */
  requestId: string
  /** 服务端处理完成时间，ISO 8601（UTC）。 */
  serverTime: string
}

/**
 * 通用错误码。按切片引入业务错误码时在此扩展，并同步服务端映射与前端展示；
 * 不允许前后端各自新增未登记的错误码。
 */
export type ApiErrorCode =
  | 'invalid_request'
  | 'unauthorized'
  | 'forbidden'
  | 'not_found'
  | 'conflict'
  | 'internal_error'

export interface ApiErrorBody {
  code: ApiErrorCode
  /** 面向使用者的安全提示；不含堆栈、SQL、连接信息或凭据。 */
  message: string
  /** 可选的结构化补充，仅放界面可安全展示的字段。 */
  details?: Record<string, unknown>
}

export interface ApiSuccessEnvelope<T> {
  ok: true
  data: T
  meta: ApiMeta
}

export interface ApiErrorEnvelope {
  ok: false
  error: ApiErrorBody
  meta: ApiMeta
}

export type ApiEnvelope<T> = ApiSuccessEnvelope<T> | ApiErrorEnvelope

/** 仅用于显式启用的合成数据技术检查，不是客户导出契约。 */
export interface TextOutputResult {
  document: import('@toprefs-customizer/design-core').DesignDocument
  layout: import('@toprefs-customizer/design-core').OutlineLayout
  generatorVersion: string
  pngBase64: string
  pdfBase64: string
}
