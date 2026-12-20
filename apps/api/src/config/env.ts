export interface DatabaseSettings {
  host: string
  port: number
  name: string
  user: string
  password: string
}

export interface ApiSettings {
  practiceAdmin?: boolean
  catalogDir?: string
  controlCheckDir?: string
  port: number
  database: DatabaseSettings
  /** node-postgres 连接串；迁移工具与运行服务共用同一份推导逻辑。 */
  databaseUrl: string
}

/** 仅用于本机开发库与测试库的占位口令，与 infra/compose.yml 默认值一致。 */
const LOCAL_DATABASE_PASSWORD = 'customizer_local_dev'

const DEFAULT_DATABASE_PORT = 55432
const DEFAULT_DATABASE_NAME = 'customizer'

function readPort(raw: string | undefined, fallback: number, variable: string): number {
  if (raw === undefined || raw.trim() === '') {
    return fallback
  }
  const value = Number(raw)
  if (!Number.isInteger(value) || value < 1 || value > 65535) {
    throw new Error(`${variable} 必须是 1-65535 之间的整数端口`)
  }
  return value
}

function readText(raw: string | undefined, fallback: string): string {
  const value = raw?.trim()
  return value ? value : fallback
}

/** 由离散连接变量推导连接串；显式 DATABASE_URL 优先，便于迁移工具与部署环境覆盖。 */
export function buildDatabaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  const explicit = env.DATABASE_URL?.trim()
  if (explicit) {
    return explicit
  }
  const user = encodeURIComponent(readText(env.DB_USER, 'customizer'))
  const password = encodeURIComponent(env.DB_PASSWORD?.trim() || LOCAL_DATABASE_PASSWORD)
  const host = readText(env.DB_HOST, '127.0.0.1')
  const port = readPort(env.DB_PORT, DEFAULT_DATABASE_PORT, 'DB_PORT')
  const name = encodeURIComponent(readText(env.DB_NAME, DEFAULT_DATABASE_NAME))
  return `postgresql://${user}:${password}@${host}:${port}/${name}?schema=public`
}

/** 读取并校验 API 运行配置；缺失项使用本机默认值，非法端口直接报错而不是静默回退。 */
export function loadApiSettings(env: NodeJS.ProcessEnv = process.env): ApiSettings {
  const password = env.DB_PASSWORD?.trim()
  return {
    port: readPort(env.API_PORT, 3210, 'API_PORT'),
    practiceAdmin: env.ENABLE_PRACTICE_ADMIN === '1' && env.ENABLE_MALL_MOCK === '1' &&
      env.ENABLE_PRODUCT_CATALOG === '1' && !env.DATABASE_URL && (env.DB_HOST ?? '127.0.0.1') === '127.0.0.1' &&
      ((env.NODE_ENV === 'test' && env.DB_NAME === 'customizer_test') ||
       (env.NODE_ENV === 'development' && (env.DB_NAME ?? 'customizer') === 'customizer')),
    database: {
      host: readText(env.DB_HOST, '127.0.0.1'),
      port: readPort(env.DB_PORT, DEFAULT_DATABASE_PORT, 'DB_PORT'),
      name: readText(env.DB_NAME, DEFAULT_DATABASE_NAME),
      user: readText(env.DB_USER, 'customizer'),
      password: password ? password : LOCAL_DATABASE_PASSWORD,
    },
    databaseUrl: buildDatabaseUrl(env),
    ...(env.ENABLE_PRODUCT_CATALOG === '1' ? { catalogDir: readText(env.PRODUCT_STORAGE_DIR, '.local-preview/product-data') } : {}),
    ...(env.NODE_ENV === 'test' && env.ENABLE_TECHNICAL_CHECKS === '1' &&
      env.DB_NAME === 'customizer_test' && (env.DB_HOST ?? '127.0.0.1') === '127.0.0.1' &&
      env.CONTROL_CHECK_DIR?.trim() ? { controlCheckDir: env.CONTROL_CHECK_DIR } : {}),
  }
}
