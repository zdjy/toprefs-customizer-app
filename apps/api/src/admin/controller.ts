import { BadRequestException, Body, Controller, ForbiddenException, Get, Headers, HttpCode, HttpException, NotFoundException, Param, Post, Query } from '@nestjs/common'
import type { AdminAccount, AdminChange } from '@toprefs-customizer/contracts'
import type { IncomingHttpHeaders } from 'node:http'
import { and, desc, eq, gt, sql } from 'drizzle-orm'
import { identifier } from '../designs/identifier'
import { AdminAccessService, adminLock, applyChange, latest, practiceAccounts, record } from './access'
import { availabilityChanges, checks, releases } from './publication-tables'
import { audit, limits } from './tables'

function parseChange(body: unknown): AdminChange {
  if (!body || typeof body !== 'object' || Object.keys(body).sort().join() !== 'account,action,expectedVersion,operationId') throw new BadRequestException()
  const { account, action, expectedVersion, operationId } = body as Record<string, unknown>
  if (typeof account !== 'number' || !Number.isSafeInteger(account) || (action !== 'grant' && action !== 'revoke') ||
    typeof expectedVersion !== 'number' || !Number.isSafeInteger(expectedVersion) || expectedVersion < 0 || expectedVersion >= 2147483647) throw new BadRequestException()
  return { account, action, expectedVersion, operationId: identifier(operationId) }
}

export function failure(error: unknown) {
  return error instanceof HttpException && error.getStatus() === 403 ? 'denied' : 'failed'
}

@Controller('v1/admin')
export class AdminController {
  constructor(private readonly access: AdminAccessService) {}

  @Get('access')
  async current(@Headers() headers: IncomingHttpHeaders) {
    return this.access.permission(await this.access.account(headers))
  }

  @Get('accounts')
  async accounts(@Headers() headers: IncomingHttpHeaders) {
    const actor = await this.access.require(headers)
    const db = this.access.database.db
    const settings = new Map((await db.select().from(limits)).map(item => [item.scope, item.value]))
    const items: AdminAccount[] = []
    for (const { account, key, legacy } of await practiceAccounts(db)) {
      const row = await latest(db, key)
      let role: AdminAccount['role'] = 'customer'
      if (row && row.phase !== 'succeeded') role = 'pending'
      else if (row?.action === 'initialize') role = 'owner'
      else if (row?.action === 'grant') role = 'administrator'
      items.push({ account, role, version: row ? row.expectedVersion + 1 : 0,
        limit: settings.get('mock:' + legacy) ?? null,
        ...(role === 'pending' && actor.role === 'owner' && row && row.action !== 'initialize' ? { pending: {
          operationId: row.operationId, account, action: row.action, expectedVersion: row.expectedVersion,
        } } : {}) })
    }
    await this.access.require(headers)
    return { items, limit: settings.get('default') ?? 100 }
  }

  @Post('administrators')
  @HttpCode(200)
  async change(@Headers() headers: IncomingHttpHeaders, @Body() body: unknown) {
    const actor = await this.access.account(headers, true)
    const input = parseChange(body)
    try {
      const current = await this.access.require(headers)
      if (current.account !== actor || current.role !== 'owner') throw new ForbiddenException()
      return await applyChange(this.access.database, this.access.store(), actor, input)
    } catch (error) {
      await record(this.access.database.db, actor, input.action, String(input.account), failure(error), input.operationId)
      throw error
    }
  }

  @Get('operations/:id')
  async operation(@Headers() headers: IncomingHttpHeaders, @Param('id') id: string, @Query('action') action?: string) {
    if (action === 'availability') {
      const operationId = identifier(id)
      return this.access.database.db.transaction(async tx => {
        await tx.execute(adminLock)
        const actor = await this.access.require(headers, false, tx)
        const [row] = await tx.select().from(availabilityChanges)
          .where(and(eq(availabilityChanges.operation, operationId), eq(availabilityChanges.actor, actor.account)))
        if (!row) return { operationId, status: 'uncommitted' }
        return { operationId, status: 'succeeded', version: row.version, listed: row.listed, availabilityRevision: row.revision }
      })
    }
    if (action === 'publish') {
      const operationId = identifier(id)
      return this.access.database.db.transaction(async tx => {
        await tx.execute(adminLock)
        const actor = await this.access.require(headers, false, tx)
        const [row] = await tx.select({ version: releases.version, listed: releases.listed, result: checks.result })
          .from(releases).innerJoin(checks, eq(checks.id, releases.checkId))
          .where(and(eq(releases.operation, operationId), eq(releases.actor, actor.account)))
        if (!row) return { operationId, status: 'uncommitted' }
        return { operationId, status: 'succeeded', version: row.version, listed: row.listed, revision: row.result.revision }
      })
    }
    if (action !== undefined) throw new BadRequestException()
    const actor = await this.access.require(headers)
    if (actor.role !== 'owner') throw new ForbiddenException()
    return this.access.lookup(actor.account, identifier(id))
  }

  @Post('limits')
  @HttpCode(200)
  async configure(@Headers() headers: IncomingHttpHeaders, @Body() body: unknown) {
    const actor = await this.access.account(headers, true)
    if (!body || typeof body !== 'object' || Object.keys(body).sort().join() !== 'account,limit') throw new BadRequestException()
    const { account, limit } = body as Record<string, unknown>
    if (account !== null && (typeof account !== 'number' || !Number.isSafeInteger(account))) throw new BadRequestException()
    if (!(account !== null && limit === null) && (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > 2147483647)) throw new BadRequestException()
    const target = String(account ?? 'default')
    const db = this.access.database.db
    try {
      return await db.transaction(async tx => {
        await tx.execute(adminLock)
        const access = await this.access.permission(actor, tx)
        if (String(access.version) !== headers['x-admin-version']) throw new ForbiddenException()
        const user = (await practiceAccounts(tx)).find(item => item.account === account)
        if (account !== null && !user) throw new NotFoundException()
        const scope = user ? 'mock:' + user.legacy : 'default'
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext('practice-limits'), 1)`)
        if (typeof limit === 'number') {
          await tx.insert(limits).values({ scope, value: limit }).onConflictDoUpdate({ target: limits.scope, set: { value: limit } })
        } else {
          await tx.delete(limits).where(eq(limits.scope, scope))
        }
        await record(tx, actor, 'limits', target, 'succeeded')
        return { account, limit }
      })
    } catch (error) {
      await record(db, actor, 'limits', target, failure(error))
      throw error
    }
  }

  @Get('operation-records')
  async records(@Headers() headers: IncomingHttpHeaders) {
    await this.access.require(headers)
    const { actor, target, action, outcome, reason, correlation, createdAt } = audit
    const items = await this.access.database.db.select({ actor, target, action, outcome, reason, correlation, createdAt })
      .from(audit).where(gt(createdAt, sql`now() - interval '180 days'`)).orderBy(desc(createdAt))
    await this.access.require(headers)
    return { items }
  }
}
