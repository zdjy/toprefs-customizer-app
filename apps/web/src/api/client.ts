import { ofetch, type FetchError, type FetchOptions, type FetchResponse } from 'ofetch'
import type { ApiEnvelope, ApiErrorCode } from '@toprefs-customizer/contracts'

/** 请求失败的统一表示：只携带可安全展示的信息，不含响应原文或堆栈。 */
export class ApiRequestError extends Error {
  readonly code: ApiErrorCode | 'network_error'
  readonly status: number | null
  readonly requestId: string | null

  constructor(code: ApiErrorCode | 'network_error', message: string, status: number | null, requestId: string | null, readonly reason?: string) {
    super(message)
    this.name = 'ApiRequestError'
    this.code = code
    this.status = status
    this.requestId = requestId
  }
}

const httpClient = ofetch.create({
  baseURL: '/api',
  timeout: 15_000,
  retry: 0,
  cache: 'no-store',
  // 非 2xx 不直接抛出：request() 需要读取统一信封或网关错误体后再归类。
  ignoreResponseError: true,
})

interface ErrorPayloadLike {
  error?: { code?: unknown; message?: unknown; details?: { reason?: unknown } }
  meta?: { requestId?: unknown }
}

function readErrorPayload(payload: unknown): { code: ApiErrorCode | null; message: string | null; requestId: string | null; reason?: string } {
  if (typeof payload !== 'object' || payload === null) {
    return { code: null, message: null, requestId: null }
  }
  const shaped = payload as ErrorPayloadLike
  const code = typeof shaped.error?.code === 'string' ? (shaped.error.code as ApiErrorCode) : null
  const message = typeof shaped.error?.message === 'string' ? shaped.error.message : null
  const requestId = typeof shaped.meta?.requestId === 'string' ? shaped.meta.requestId : null
  const reason = shaped.error?.details?.reason
  return { code, message, requestId, reason: typeof reason === 'string' ? reason : undefined }
}

function httpError(status: number, requestId: string | null, body: unknown): ApiRequestError {
  const payload = readErrorPayload(body)
  if (payload.code !== null && payload.message !== null) {
    return new ApiRequestError(payload.code, payload.message, status, requestId ?? payload.requestId, payload.reason)
  }
  // 代理或网关返回的非信封错误不透传原文。
  return new ApiRequestError(
    status >= 500 ? 'network_error' : 'invalid_request',
    status >= 500 ? '无法连接运行服务，请确认服务已启动' : '请求未被服务接受，请稍后重试',
    status,
    requestId,
  )
}

/** 二进制端点不解信封，但与 JSON 请求复用超时、禁缓存和安全错误。 */
export async function requestBinary(path: string, options: FetchOptions<'arrayBuffer'> = {}): Promise<ArrayBuffer> {
  return (await requestBinaryResponse(path, options)).bytes
}

/** 保留状态和媒体类型，供同时返回排队信封与私有图片的端点解析。 */
export async function requestBinaryResponse(path: string, options: FetchOptions<'arrayBuffer'> = {}) {
  let response: FetchResponse<ArrayBuffer>
  try {
    response = await httpClient.raw(path, { ...options, responseType: 'arrayBuffer' })
  } catch (error: unknown) {
    const failure = error as FetchError
    throw new ApiRequestError('network_error', '无法连接运行服务，请确认服务已启动', failure.response?.status ?? null, null)
  }
  const requestId = response.headers.get('x-request-id')
  if (response.status >= 400) {
    let payload: unknown
    try {
      payload = JSON.parse(new TextDecoder().decode(response._data)) as unknown
    } catch {
      // 非 JSON 错误体交给统一安全回退，不展示网关或二进制原文。
      payload = null
    }
    throw httpError(response.status, requestId, payload)
  }
  if (!(response._data instanceof ArrayBuffer) || response._data.byteLength === 0) {
    throw new ApiRequestError('internal_error', '接口返回结构不符合预期', response.status, requestId)
  }
  return { bytes: response._data, status: response.status, contentType: response.headers.get('content-type') }
}

/**
 * 读取统一信封并返回 data。
 * 传输失败、网关级 5xx、业务失败与结构异常都转换成 ApiRequestError，调用方只需处理一种错误类型。
 */
export async function request<T>(path: string, options: FetchOptions<'json'> = {}): Promise<T> {
  let response: FetchResponse<unknown>
  try {
    response = await httpClient.raw<unknown>(path, options)
  } catch (error) {
    const failure = error as FetchError
    throw new ApiRequestError(
      'network_error',
      '无法连接运行服务，请确认服务已启动',
      failure.response?.status ?? null,
      failure.response?.headers.get('x-request-id') ?? null,
    )
  }

  const requestId = response.headers.get('x-request-id')
  if (response.status >= 400) {
    throw httpError(response.status, requestId, response._data)
  }

  const body = response._data
  if (typeof body !== 'object' || body === null || !('ok' in body)) {
    throw new ApiRequestError('internal_error', '接口返回结构不符合预期', response.status, requestId)
  }

  const envelope = body as ApiEnvelope<T>
  if (envelope.ok) {
    return envelope.data
  }
  throw new ApiRequestError(
    envelope.error.code,
    envelope.error.message,
    response.status,
    requestId ?? envelope.meta.requestId,
  )
}
