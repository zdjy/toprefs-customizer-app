import type { ApiSettings } from './env'

/** DI 令牌：运行配置在应用启动时解析一次，后续只读复用。 */
export const API_SETTINGS = Symbol('API_SETTINGS')

export type { ApiSettings }
