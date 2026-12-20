import { ConflictException, ForbiddenException, Inject, Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common'
import type { AdminAccess, AdminAction, AdminChange, AdminOutcome, ControlReceipt } from '@toprefs-customizer/contracts'
import { and, desc, eq, lte, sql } from 'drizzle-orm'
import { randomUUID } from 'node:crypto'
import type { IncomingHttpHeaders } from 'node:http'
import path from 'node:path'
import { API_SETTINGS, type ApiSettings } from '../config/settings'
import { CheckDirectory } from '../control/control.store'
import { DatabaseService } from '../database/database.service'
import { accounts } from '../local-mall/tables'
import { IdentityService, requireWrite } from '../session/identity'
import { practiceIds } from '../session/tmart'
import { audit, permissions } from './tables'

type Db = Pick<DatabaseService['db'], 'select' | 'insert' | 'execute'>
type Change = Omit<AdminChange, 'action'> & { action: AdminChange['action'] | 'initialize' }
type Permission = typeof permissions.$inferSelect
export const adminLock = sql`select pg_advisory_xact_lock(hashtext('practice-admin'), 1)`

export function practiceDirectory(settings: ApiSettings) {
  if (!settings.practiceAdmin || !settings.catalogDir) throw new NotFoundException()
  return path.resolve(settings.catalogDir, 'practice-control')
}

export async function practiceAccounts(db: Db) {
  const rows = await db.select({ account: accounts.id, key: accounts.key, legacy: accounts.legacy })
    .from(accounts).where(eq(accounts.enabled, true)).orderBy(accounts.id)
  if (rows.some(row => practiceIds.get(row.account) !== row.legacy)) throw new ForbiddenException()
  return rows.filter(row => row.legacy !== 't')
}

export async function latest(db: Db, key: string) {
  const [row] = await db.select().from(permissions).where(eq(permissions.targetId, key))
    .orderBy(desc(permissions.expectedVersion)).limit(1)
  return row
}

export async function record(db: Db, actor: number, action: AdminAction, target: string,
  outcome: AdminOutcome, correlation: string = randomUUID(), reason?: string) {
  await db.insert(audit).values({ actor, action, target, outcome, correlation, reason })
}

async function confirmed(store: CheckDirectory, row: Permission) {
  if (row.phase !== 'succeeded') return false
  try {
    return await store.matches(row, 'intent') && await store.matches(row, 'confirmation')
  } catch {
    return false
  }
}

export async function applyChange(database: DatabaseService, store: CheckDirectory, actor: number,
  input: Change): Promise<ControlReceipt> {
  const { account, action, expectedVersion, operationId } = input
  const row = await database.db.transaction(async tx => {
    await tx.execute(adminLock)
    const target = (await practiceAccounts(tx)).find(item => item.account === account)
    if (!target) throw new NotFoundException()
    const [prior] = await tx.select().from(permissions).where(eq(permissions.operationId, operationId))
    if (prior) {
      if (prior.actor !== actor || prior.targetId !== target.key || prior.action !== action ||
          prior.expectedVersion !== expectedVersion) throw new ConflictException()
      return prior
    }
    if (action === 'initialize') {
      const [owner] = await tx.select().from(permissions).where(eq(permissions.action, 'initialize'))
      if (owner) throw new ConflictException()
    } else {
      const source = (await practiceAccounts(tx)).find(item => item.account === actor)
      const owner = source && await latest(tx, source.key)
      if (!owner || owner.action !== 'initialize' || actor === account || !await confirmed(store, owner)) throw new ForbiddenException()
    }
    const previous = await latest(tx, target.key)
    if ((previous ? previous.expectedVersion + 1 : 0) !== expectedVersion ||
        (previous && !await confirmed(store, previous)) || (action === 'revoke') !== (previous?.action === 'grant')) {
      throw new ConflictException()
    }
    const [created] = await tx.insert(permissions).values({ operationId, actor, targetId: target.key,
      action, expectedVersion, phase: 'pending' }).returning()
    return created
  })
  // 待办先提交，撤权从此刻起生效。重复请求只推进同一个操作号。
  try {
    if (row.phase === 'pending') {
      await store.write(row, 'intent')
      await database.db.update(permissions).set({ phase: 'committed' })
        .where(and(eq(permissions.operationId, operationId), eq(permissions.phase, 'pending')))
    }
    if (row.phase !== 'succeeded' && await store.matches(row, 'intent')) {
      await store.write(row, 'confirmation')
      await database.db.transaction(async tx => {
        await tx.execute(adminLock)
        if (!await store.matches(row, 'intent') || !await store.matches(row, 'confirmation')) throw new ServiceUnavailableException()
        const changed = await tx.update(permissions).set({ phase: 'succeeded' })
          .where(and(eq(permissions.operationId, operationId), eq(permissions.phase, 'committed'))).returning()
        if (changed.length) await record(tx, actor, action, String(account), 'succeeded', operationId)
      })
    }
    const [current] = await database.db.select().from(permissions).where(eq(permissions.operationId, operationId))
    if (!await confirmed(store, current)) throw new ServiceUnavailableException()
    return { operationId, status: 'succeeded' }
  } catch {
    await record(database.db, actor, action, String(account), 'failed', operationId)
    return { operationId, status: 'unknown' }
  }
}

@Injectable()
export class AdminAccessService {
  private sweepTimer?: NodeJS.Timeout
  constructor(readonly database: DatabaseService, private readonly identity: IdentityService,
    @Inject(API_SETTINGS) private readonly settings: ApiSettings) {}

  async onModuleInit() {
    if (!this.settings.practiceAdmin) return
    const sweep = async () => {
      await this.database.db.delete(audit).where(lte(audit.createdAt, sql`now() - interval '180 days'`))
    }
    await sweep()
    this.sweepTimer = setInterval(() => {
      void sweep().catch(() => Logger.warn('practice_audit_cleanup_failed', AdminAccessService.name))
    }, 60 * 60 * 1000)
    this.sweepTimer.unref()
  }

  onModuleDestroy() { clearInterval(this.sweepTimer) }

  store() { return new CheckDirectory(practiceDirectory(this.settings)) }

  async account(headers: IncomingHttpHeaders, write = false, db: Db = this.database.db) {
    practiceDirectory(this.settings)
    if (write) requireWrite(headers)
    const owner = await this.identity.currentCustomer(headers)
    const source = (await practiceAccounts(db)).find(item => 'mock:' + item.legacy === owner)
    if (!source) throw new ForbiddenException()
    return source.account
  }

  async permission(account: number, db: Db = this.database.db): Promise<AdminAccess> {
    const source = (await practiceAccounts(db)).find(item => item.account === account)
    const row = source && await latest(db, source.key)
    if (!row || !['initialize', 'grant'].includes(row.action) || !await confirmed(this.store(), row)) throw new ForbiddenException()
    return { account, role: row.action === 'initialize' ? 'owner' : 'administrator', version: row.expectedVersion + 1 }
  }

  async require(headers: IncomingHttpHeaders, write = false, db: Db = this.database.db) {
    const access = await this.permission(await this.account(headers, write, db), db)
    if (headers['x-admin-version'] !== String(access.version)) throw new ForbiddenException()
    return access
  }

  async lookup(actor: number, operationId: string): Promise<ControlReceipt> {
    const [row] = await this.database.db.select().from(permissions)
      .where(and(eq(permissions.operationId, operationId), eq(permissions.actor, actor)))
    if (!row) throw new NotFoundException()
    return { operationId, status: await confirmed(this.store(), row) ? 'succeeded' : 'unknown' }
  }
}
