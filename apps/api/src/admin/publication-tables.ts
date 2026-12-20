import { sql } from 'drizzle-orm'
import { boolean, integer, jsonb, pgSequence, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import type { PublicationCheck } from '@toprefs-customizer/contracts'
import { products, versions } from '../catalog/tables'

// Customer identifiers must fit the v2 decimal format and be independent of the draft UUID.
export const practiceNumbers = pgSequence('practice_product_numbers', { startWith: 1, maxValue: Number.MAX_SAFE_INTEGER })
export const checks = pgTable('publication_checks', {
  id: uuid('id').primaryKey().default(sql`uuidv7()`),
  operation: uuid('operation').notNull().unique(),
  product: uuid('product').notNull().references(() => products.id),
  actor: integer('actor').notNull(),
  authorization: integer('authorization').notNull(),
  generator: text('generator').notNull(),
  availabilityRevision: integer('availability_revision'),
  result: jsonb('result').notNull().$type<Omit<PublicationCheck, 'checkId' | 'items'>>(),
  photos: jsonb('photos').notNull().$type<string[]>(),
})

export const releases = pgTable('product_releases', {
  operation: uuid('operation').primaryKey(),
  actor: integer('actor').notNull(),
  requestDigest: text('request_digest').notNull(),
  checkId: uuid('check_id').notNull().unique().references(() => checks.id),
  version: uuid('version').notNull().unique().references(() => versions.id),
  listed: boolean('listed').notNull(),
  created: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
})

export const availabilityChanges = pgTable('product_availability_changes', {
  operation: uuid('operation').primaryKey(),
  actor: integer('actor').notNull(),
  product: uuid('product').notNull().references(() => products.id),
  version: uuid('version').notNull().references(() => versions.id),
  listed: boolean('listed').notNull(),
  revision: integer('revision').notNull(),
  created: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
})
