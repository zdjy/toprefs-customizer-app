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
  /** 仅前端模拟适配层生成的模拟信封带此标记；真实服务端响应不包含。 */
  mock?: true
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

export * from './admin'
export interface TrashEntry {
  designId: string
  designName: string | null
  generation: number
  revision: number
  account?: number
  source: 'customer' | 'admin'
  deletedAt: string
  expiresAt: string
  expired: boolean
  canRestore: boolean
  used: number
  limit: number
}
export interface TrashReceipt {
  operationId: string
  status: 'succeeded' | 'full' | 'expired' | 'unknown'
}

export interface ControlRequest {
  operationId: string
  action: 'grant' | 'revoke'
  expectedVersion: number
  targetId: string
}

export interface ControlReceipt {
  operationId: string
  status: 'pending' | 'succeeded' | 'failed' | 'unknown'
}

export interface Membership {
  label: string
  active: boolean
  expiresOn: string | null
}
export type SessionResult =
  | { status: 'unavailable' | 'guest' | 'expired' }
  | { status: 'authenticated'; id: string; name: string; membership?: Membership | null }

export interface MallItem {
  id: string
  name: string
  image: string
  faceImages?: string[]
  price?: string | null
  salePrice?: string | null
  originalPrice?: string | null
  categoryId?: string | null
  category?: string
  brand?: string
  description?: string
  featured?: boolean
  stock?: number | null
  sku?: string | null
  designable?: boolean
  summary?: string
  variants: Array<{
    id: string
    label: string
    name?: string
    image?: string
    price?: string | null
    stock?: number | null
    soldOut?: boolean
    designable?: boolean
    sku?: string | null
    color?: string | null
    optionType?: string | null
    accessory?: string | null
    size?: string | null
    model?: string | null
  }>
}
export interface MallContext {
  contextId?: string
  product: MallItem
  variantId: string | null
  context: EditingContextResult
}

export interface ProductListResult {
  items: { id: string; name: string; synthetic: true }[]
}
export type EditingContextResult = import('@toprefs-customizer/design-core').EditingContext

export * from './mock'

/** 仅用于显式启用的合成数据技术检查，不是客户导出契约。 */
export interface TextOutputResult {
  document: import('@toprefs-customizer/design-core').DesignDocument
  layout: import('@toprefs-customizer/design-core').OutlineLayout
  generatorVersion: string
  pngBase64: string
  pdfBase64: string
}

export interface PrintRisk {
  face: string
  region: string
  layer: number
  ppi: number
  level: 'low' | 'very-low'
}

export interface PrintCheck {
  listed: boolean
  checkId: string
  expiresAt: number
  risks: PrintRisk[]
}

export interface ProductionRequest extends Omit<EffectRequest, 'purpose'> {
  purpose: 'production'
  checkId: string
  confirmed: boolean
}

export interface ProductionJob extends Omit<ExportJob, 'files'> {
  files: { key: 'production'; name: string }[]
}

export interface EffectFile {
  key: string
  name: string
  width: number
  height: number
}
export interface ExportJob {
  jobId: string
  revision: number
  status: 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled'
  files: EffectFile[]
}
export interface EffectRequest {
  purpose: 'effect'
  operationId: string
  designId: string
  revision: number
}
