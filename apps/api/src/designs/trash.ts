import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, Headers, HttpCode, HttpException, Inject, Req, NotFoundException, Param, Post, Query } from '@nestjs/common'
import type { IncomingHttpHeaders, IncomingMessage } from 'node:http'
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm'
import { AdminAccessService, adminLock, practiceAccounts, record } from '../admin/access'
import type { DatabaseService } from '../database/database.service'
import { audit } from '../admin/tables'
import { API_SETTINGS, type ApiSettings } from '../config/settings'
import { visibleDesign } from './visibility'
import { identifier } from './identifier'
import { DesignsService } from './service'
import { designs, trashOperations } from './tables'

type Transaction = Parameters<Parameters<DatabaseService['db']['transaction']>[0]>[0]
type Operation = typeof trashOperations.$inferSelect
type Source = Operation['source']

@Controller('v2')
export class TrashController {
  constructor(private readonly access: AdminAccessService, private readonly library: DesignsService,
    @Inject(API_SETTINGS) private readonly settings: ApiSettings) {}

  private async actor(headers: IncomingHttpHeaders, source: Source, tx: Transaction, write = false) {
    if (source === 'customer') return this.access.account(headers, write, tx)
    await tx.execute(adminLock)
    return (await this.access.require(headers, write, tx)).account
  }

  @Get('designs/trash')
  customerList(@Headers() headers: IncomingHttpHeaders, @Query() query: Record<string, string>) {
    return this.list(headers, 'customer', query)
  }

  @Get('admin/designs/trash')
  adminList(@Headers() headers: IncomingHttpHeaders, @Query() query: Record<string, string>) {
    return this.list(headers, 'admin', query)
  }

  private list(headers: IncomingHttpHeaders, source: Source, query: Record<string, string>) {
    const page = Number(query.page ?? 1)
    if (!Number.isSafeInteger(page) || page < 1 || page > 100000 ||
      Object.keys(query).some(key => key !== 'page' && !(key === 'account' && source === 'admin'))) throw new BadRequestException()
    return this.access.database.db.transaction(async tx => {
      const actor = await this.actor(headers, source, tx)
      const [pending] = await tx.select({ key: trashOperations.operationId, action: trashOperations.action,
        id: trashOperations.targetId, generation: trashOperations.expectedVersion, revision: trashOperations.revision })
        .from(trashOperations).where(and(source === 'admin' ? undefined : eq(trashOperations.actor, actor), eq(trashOperations.source, source),
          inArray(trashOperations.phase, ['pending', 'committed']))).orderBy(trashOperations.createdAt).limit(1)
      const users = (await practiceAccounts(tx)).filter(user => source === 'customer' ? user.account === actor :
        query.account === undefined || user.account === Number(query.account))
      const accounts = new Map(users.map(user => ['mock:' + user.legacy, user.account]))
      const rows = await tx.select({ designId: designs.id, designName: designs.designName, owner: designs.owner,
        source: designs.trashSource, generation: designs.trashGeneration, revision: designs.revision,
        deletedAt: designs.deletedAt, expiresAt: designs.expiresAt, expired: sql<boolean>`clock_timestamp() >= ${designs.expiresAt}` })
        .from(designs).where(and(eq(designs.status, 'trashed'), isNull(designs.pending), inArray(designs.owner, [...accounts.keys()])))
        .orderBy(desc(designs.deletedAt), desc(designs.id)).offset((page - 1) * 20).limit(21)
      const usage = new Map<string, { used: number; limit: number }>()
      for (const owner of new Set(rows.map(row => row.owner))) usage.set(owner, await this.library.usage(owner, tx))
      return { pending, more: rows.length > 20, items: rows.slice(0, 20).map(({ owner, ...row }) => ({ ...row,
        ...(source === 'admin' ? { account: accounts.get(owner) } : {}), ...usage.get(owner),
        canRestore: !row.expired && (source === 'admin' || row.source === 'customer'),
      })) }
    })
  }

  @Get('designs/trash/operations/:id')
  customerResult(@Headers() headers: IncomingHttpHeaders, @Param('id') id: string) {
    return this.lookup(headers, 'customer', identifier(id))
  }

  @Get('admin/designs/trash/operations/:id')
  adminResult(@Headers() headers: IncomingHttpHeaders, @Param('id') id: string) {
    return this.lookup(headers, 'admin', identifier(id))
  }

  private async lookup(headers: IncomingHttpHeaders, source: Source, operationId: string) {
    const row = await this.access.database.db.transaction(async tx => {
      const actor = await this.actor(headers, source, tx)
      const [operation] = await tx.select().from(trashOperations).where(and(eq(trashOperations.operationId, operationId),
        source === 'admin' ? undefined : eq(trashOperations.actor, actor), eq(trashOperations.source, source)))
      if (!operation) throw new NotFoundException()
      return operation
    })
    if (row.phase === 'full' || row.phase === 'expired') return { operationId, status: row.phase }
    const store = this.access.store()
    if (row.phase === 'succeeded' && await store.matches(row, 'intent').catch(() => false) &&
      await store.matches(row, 'confirmation').catch(() => false)) return { operationId, status: 'succeeded' }
    return { operationId, status: 'unknown' }
  }

  @Post(['designs/:id/trash', 'designs/:id/restore'])
  @HttpCode(200)
  customerChange(@Headers() headers: IncomingHttpHeaders, @Param('id') id: string, @Body() body: unknown, @Req() req: IncomingMessage) {
    return this.change(headers, 'customer', id, body, req)
  }

  @Post(['admin/designs/:id/trash', 'admin/designs/:id/restore'])
  @HttpCode(200)
  async adminChange(@Headers() headers: IncomingHttpHeaders, @Param('id') id: string, @Body() body: unknown, @Req() req: IncomingMessage) {
    const actor = await this.access.account(headers, true)
    const operationId = identifier(headers['idempotency-key'])
    const target = identifier(id)
    try {
      return await this.change(headers, 'admin', target, body, req)
    } catch (error) {
      const outcome = error instanceof ForbiddenException ? 'denied' : 'failed'
      await this.access.database.db.transaction(async tx => {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${operationId}), 2)`)
        const [existing] = await tx.select({ id: audit.id }).from(audit).where(and(eq(audit.actor, actor),
          eq(audit.target, target), eq(audit.action, 'design'), eq(audit.correlation, operationId), eq(audit.outcome, outcome)))
        if (!existing) await record(tx, actor, 'design', target, outcome, operationId, this.action(req))
      })
      throw error
    }
  }

  private action(req: IncomingMessage) {
    const action = req.url?.split('?')[0].replace(/[/]$/, '').split('/').pop()?.toLowerCase()
    if (action !== 'trash' && action !== 'restore') throw new BadRequestException()
    return action
  }

  private async change(headers: IncomingHttpHeaders, source: Source, id: string, body: unknown, req: IncomingMessage) {
    const action = this.action(req)
    const operationId = identifier(headers['idempotency-key'])
    const targetId = identifier(id)
    if (!body || typeof body !== 'object' || Object.keys(body).sort().join() !== 'generation,revision') throw new BadRequestException()
    const { generation, revision } = body as Record<string, unknown>
    if (typeof generation !== 'number' || !Number.isSafeInteger(generation) || generation < 0 ||
      typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 1) throw new BadRequestException()
    const db = this.access.database.db
    const operation = await db.transaction(async tx => {
      const actor = await this.actor(headers, source, tx, true)
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${operationId}), 2)`)
      const [prior] = await tx.select().from(trashOperations).where(eq(trashOperations.operationId, operationId))
      if (prior) {
        if ((source === 'customer' && prior.actor !== actor) || prior.targetId !== targetId || prior.source !== source || prior.action !== action ||
          prior.expectedVersion !== generation || prior.revision !== revision) throw new ConflictException()
        return prior
      }
      const [row] = await tx.select().from(designs).where(eq(designs.id, targetId)).for('update')
      const user = (await practiceAccounts(tx)).find(item => 'mock:' + item.legacy === row?.owner)
      if (!row || !user || (source === 'customer' && user.account !== actor)) throw new NotFoundException()
      if (row.pending || row.trashGeneration !== generation || row.revision !== revision ||
        row.status !== (action === 'trash' ? 'active' : 'trashed')) throw new ConflictException()
      if (action === 'trash' && row.trashGeneration > 0) {
        const [visible] = await tx.select({ id: designs.id }).from(designs)
          .where(and(eq(designs.id, targetId), await visibleDesign(tx, this.settings, row.owner, targetId)))
        if (!visible) throw new NotFoundException()
      }
      if (action === 'restore' && source === 'customer' && row.trashSource !== source) throw new ForbiddenException()
      const [created] = await tx.insert(trashOperations).values({ operationId, actor, source, targetId, action,
        expectedVersion: generation, revision, phase: 'pending' }).returning()
      await tx.update(designs).set({ pending: operationId }).where(eq(designs.id, targetId))
      return created
    })
    const store = this.access.store()
    try {
      if (operation.phase === 'pending') {
        await store.write(operation, 'intent')
        await this.commit(headers, operation)
      }
      const [current] = await db.select().from(trashOperations).where(eq(trashOperations.operationId, operationId))
      if (current.phase === 'committed' && await store.matches(current, 'intent')) {
        await store.write(current, 'confirmation')
        await db.transaction(async tx => {
          const actor = await this.actor(headers, source, tx, true)
          if (!await store.matches(current, 'intent') || !await store.matches(current, 'confirmation')) throw new Error('control_record_mismatch')
          const changed = await tx.update(trashOperations).set({ phase: 'succeeded' })
            .where(and(eq(trashOperations.operationId, operationId), eq(trashOperations.phase, 'committed'))).returning()
          if (changed.length) {
            const released = await tx.update(designs).set({ pending: null }).where(eq(designs.pending, operationId)).returning()
            if (released.length !== 1) throw new ConflictException()
            if (source === 'admin') await record(tx, actor, 'design', targetId, 'succeeded', operationId, action)
          }
        })
      }
    } catch (error) {
      if (error instanceof HttpException) throw error
      return { operationId, status: 'unknown' }
    }
    return this.lookup(headers, source, operationId)
  }

  private async commit(headers: IncomingHttpHeaders, operation: Operation) {
    const { targetId, operationId, source, action } = operation
    await this.access.database.db.transaction(async tx => {
      if (source === 'admin') await tx.execute(adminLock)
      const [row] = await tx.select().from(designs).where(eq(designs.id, targetId))
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${row.owner}))`)
      const actor = await this.actor(headers, source, tx, true)
      if (source === 'customer' && actor !== operation.actor) throw new ForbiddenException()
      const [current] = await tx.select().from(trashOperations).where(eq(trashOperations.operationId, operationId)).for('update')
      if (current.phase !== 'pending') return
      const pending = and(eq(designs.id, targetId), eq(designs.pending, operationId),
        eq(designs.trashGeneration, operation.expectedVersion), eq(designs.revision, operation.revision))
      let phase: Operation['phase'] = 'committed'
      if (action === 'trash') {
        const changed = await tx.update(designs).set({ status: 'trashed', trashSource: source,
          trashGeneration: operation.expectedVersion + 1, deletedAt: sql`statement_timestamp()`,
          expiresAt: sql`statement_timestamp() + interval '720 hours'` }).where(pending).returning()
        if (!changed.length) throw new ConflictException()
      } else {
        await tx.execute(sql`select pg_advisory_xact_lock_shared(hashtext('practice-limits'), 1)`)
        const { used, limit } = await this.library.usage(row.owner, tx)
        const [restored] = await tx.update(designs).set({ status: 'active', trashSource: null, deletedAt: null, expiresAt: null })
          .where(and(pending, eq(designs.status, 'trashed'), sql`${designs.expiresAt} > clock_timestamp()`, sql`${used}::integer < ${limit}::integer`)).returning()
        if (!restored) {
          const [failure] = await tx.update(designs).set({ pending: null }).where(pending)
            .returning({ expired: sql<boolean>`${designs.expiresAt} <= clock_timestamp()` })
          if (!failure) throw new ConflictException()
          phase = failure.expired ? 'expired' : 'full'
        }
      }
      await tx.update(trashOperations).set({ phase }).where(eq(trashOperations.operationId, operationId))
      if (source === 'admin' && phase !== 'committed') await record(tx, actor, 'design', targetId, 'failed', operationId, action)
    })
  }
}
