import { Injectable, Logger } from '@nestjs/common'
import { createHash } from 'node:crypto'
import { and, eq, isNull, sql } from 'drizzle-orm'
import type { ControlReceipt, ControlRequest } from '@toprefs-customizer/contracts'
import { DatabaseService } from '../database/database.service'
import { operations, records, targets } from '../database/schema'
import type { ControlStore, Operation } from './control.store'

// 本机单主体合成实例，真实管理权限不读这些表。
const actor = 'technical-check'
const key = (id: string) => and(eq(operations.actor, actor), eq(operations.operationId, id))
export class OperationConflict extends Error {}

@Injectable()
export class ControlService {
  private readonly logger = new Logger(ControlService.name)
  private readonly active = new Set<string>()
  constructor(private readonly database: DatabaseService) {}

  private async reserve(input: ControlRequest): Promise<Operation> {
    const { operationId, targetId, action, expectedVersion } = input
    const digest = createHash('sha256').update(JSON.stringify([targetId, action, expectedVersion])).digest('hex')
    return this.database.db.transaction(async tx => {
      // 包括还没有记录可锁的首次并发请求。
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${operationId}, 0))`)
      const [existing] = await tx.select().from(operations).where(key(operationId))
      if (existing) {
        if (digest !== existing.digest) throw new OperationConflict()
        return existing
      }
      await tx.insert(targets).values({ targetId }).onConflictDoNothing()
      const reserved = await tx.update(targets).set({ pending: operationId, allowed: false })
        .where(and(eq(targets.targetId, targetId), eq(targets.version, expectedVersion), isNull(targets.pending)))
        .returning({ id: targets.id })
      const [row] = await tx.insert(operations).values({ ...input, actor, digest, phase: reserved.length ? 'pending' : 'failed' }).returning()
      if (!reserved.length) await tx.insert(records).values({ operation: row.id, applied: false })
      return row
    })
  }

  private async advance(row: Operation, from: 'pending' | 'committed') {
    return this.database.db.transaction(async tx => {
      const committing = from === 'pending'
      const [next] = await tx.update(operations).set({ phase: committing ? 'committed' : 'succeeded' })
        .where(and(eq(operations.id, row.id), eq(operations.phase, from))).returning()
      if (!next) return null
      const version = row.expectedVersion + 1
      const changed = await tx.update(targets).set(committing ? { version } : { allowed: row.action === 'grant', pending: null })
        .where(and(eq(targets.targetId, row.targetId), eq(targets.pending, row.operationId),
          eq(targets.version, committing ? row.expectedVersion : version))).returning({ id: targets.id })
      if (!changed.length) throw new Error('control_version_mismatch')
      if (committing) await tx.insert(records).values({ operation: row.id, applied: true })
      return next
    })
  }

  async submit(input: ControlRequest, store: ControlStore): Promise<ControlReceipt> {
    const row = await this.reserve(input)
    const { operationId } = row
    const unknown = { operationId, status: 'unknown' } as const
    if (this.active.has(operationId)) return { operationId, status: 'pending' }
    this.active.add(operationId)
    try {
      let current: Operation | null = row
      if (row.phase === 'pending') {
        await store.write(row, 'intent')
        current = await this.advance(row, 'pending')
      }
      if (current?.phase === 'committed' && await store.matches(current, 'intent')) {
        await store.write(current, 'confirmation')
        if (await store.matches(current, 'intent')) await this.advance(current, 'committed')
      }
    } catch {
      this.logger.warn('control_verification_required')
      return unknown
    } finally {
      this.active.delete(operationId)
    }
    return await this.lookup(operationId, store) ?? unknown
  }

  async lookup(operationId: string, store: ControlStore): Promise<ControlReceipt | null> {
    const [row] = await this.database.db.select().from(operations).where(key(operationId))
    if (!row) return null
    if (row.phase === 'failed') return { operationId, status: 'failed' }
    if (row.phase === 'succeeded') {
      try {
        if (await store.matches(row, 'intent') && await store.matches(row, 'confirmation')) {
          return { operationId, status: 'succeeded' }
        }
      } catch {
        this.logger.warn('control_store_unavailable')
      }
    }
    return { operationId, status: this.active.has(operationId) ? 'pending' : 'unknown' }
  }
}
