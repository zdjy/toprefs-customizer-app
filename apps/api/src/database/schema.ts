export * from '../catalog/tables'
export * from '../designs/tables'
import { sql } from 'drizzle-orm'
import { boolean, check, integer, pgTable, timestamp, unique, uuid, varchar } from 'drizzle-orm/pg-core'

// 技术样例：版本号按目标排序，未核实的操作保留占位，禁止下一次变更越过它。
export const targets = pgTable('control_check_targets', {
  id: uuid('id').primaryKey().default(sql`uuidv7()`),
  targetId: uuid('target_id').notNull().unique(),
  version: integer('version').notNull().default(0),
  allowed: boolean('allowed').notNull().default(false),
  pending: uuid('pending'),
})
export const operations = pgTable('control_check_operations', {
  id: uuid('id').primaryKey().default(sql`uuidv7()`),
  actor: varchar('actor', { length: 32 }).notNull(),
  operationId: uuid('operation_id').notNull(),
  targetId: uuid('target_id').notNull().references(() => targets.targetId, { onDelete: 'restrict' }),
  action: varchar('action', { length: 6, enum: ['grant', 'revoke'] }).notNull(),
  expectedVersion: integer('expected_version').notNull(),
  digest: varchar('digest', { length: 64 }).notNull(),
  phase: varchar('phase', { length: 12, enum: ['pending', 'committed', 'succeeded', 'failed'] }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [unique().on(t.actor, t.operationId), check('control_check_action', sql`${t.action} in ('grant','revoke')`),
  check('control_check_phase', sql`${t.phase} in ('pending','committed','succeeded','failed')`)])
export const records = pgTable('control_check_records', {
  id: uuid('id').primaryKey().default(sql`uuidv7()`),
  operation: uuid('operation').notNull().unique().references(() => operations.id, { onDelete: 'restrict' }),
  applied: boolean('applied').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
})

export * from '../effects/table'
export * from '../local-mall/tables'
export * from '../admin/tables'
export * from '../admin/draft-tables'
export * from '../admin/publication-tables'
