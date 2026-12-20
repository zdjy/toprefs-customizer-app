import { sql } from 'drizzle-orm'
import { integer, pgTable, text, timestamp, unique, uniqueIndex, uuid } from 'drizzle-orm/pg-core'
import type { AdminAction, AdminOutcome } from '@toprefs-customizer/contracts'
import { accounts } from '../local-mall/tables'

// 每个目标的最新一条就是当前授权状态。待核对期间禁止回退到旧授权。
export const permissions = pgTable('practice_permissions', {
  operationId: uuid('operation_id').primaryKey(),
  actor: integer('actor').notNull(),
  targetId: uuid('target_id').notNull().references(() => accounts.key),
  action: text('action').notNull().$type<'initialize' | 'grant' | 'revoke'>(),
  expectedVersion: integer('expected_version').notNull(),
  phase: text('phase').notNull().$type<'pending' | 'committed' | 'succeeded'>(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, table => [unique().on(table.targetId, table.expectedVersion),
  uniqueIndex('practice_single_owner').on(table.action).where(sql`${table.action} = 'initialize'`)])

export const limits = pgTable('practice_design_limits', {
  scope: text('scope').primaryKey(),
  value: integer('value').notNull(),
})

export const audit = pgTable('practice_audit', {
  id: uuid('id').primaryKey().default(sql`uuidv7()`),
  actor: integer('actor').notNull(),
  target: text('target').notNull(),
  action: text('action').notNull().$type<AdminAction>(),
  outcome: text('outcome').notNull().$type<AdminOutcome>(),
  reason: text('reason'),
  correlation: uuid('correlation').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
})
