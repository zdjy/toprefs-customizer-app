import { Inject, Injectable, Logger, OnModuleDestroy } from '@nestjs/common'
import { sql } from 'drizzle-orm'
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres'
import { Pool } from 'pg'
import { describeDatabaseFailure, UnreadableServerVersionError } from '../health/health-status'
import { API_SETTINGS, type ApiSettings } from '../config/settings'

/**
 * 数据访问入口：node-postgres 连接池 + Drizzle 查询构建器。
 * 启动时不强制连接，健康检查按需查询，使数据库故障表现为受控降级而不是进程崩溃。
 */
@Injectable()
export class DatabaseService implements OnModuleDestroy {
  private readonly logger = new Logger(DatabaseService.name)
  private readonly pool: Pool
  private readonly db: NodePgDatabase

  constructor(@Inject(API_SETTINGS) settings: ApiSettings) {
    this.pool = new Pool({
      host: settings.database.host,
      port: settings.database.port,
      database: settings.database.name,
      user: settings.database.user,
      password: settings.database.password,
      max: 2,
      connectionTimeoutMillis: 3000,
      idleTimeoutMillis: 10000,
    })
    this.db = drizzle(this.pool)
    // 空闲连接被数据库单方面关闭时，pg 会抛出 error 事件；不处理会终止进程。
    this.pool.on('error', (error: unknown) => {
      this.logger.warn(`空闲数据库连接异常：${describeDatabaseFailure(error)}`)
    })
  }

  /** 读取 PostgreSQL 主版本号，用于确认接口读取的是真实数据库而非固定占位值。 */
  async readServerMajorVersion(): Promise<string> {
    const result = await this.db.execute<{ version_num: string }>(
      sql`select current_setting('server_version_num') as version_num`,
    )
    const raw = result.rows[0]?.version_num
    const numeric = raw === undefined ? Number.NaN : Number(raw)
    if (!Number.isInteger(numeric)) {
      throw new UnreadableServerVersionError()
    }
    return String(Math.floor(numeric / 10000))
  }

  async onModuleDestroy(): Promise<void> {
    await this.pool.end()
  }
}
