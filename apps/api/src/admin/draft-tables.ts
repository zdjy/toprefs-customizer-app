import { sql } from 'drizzle-orm'
import { pgTable, integer, uuid, text, jsonb, unique, timestamp } from 'drizzle-orm/pg-core'
import type { DraftPurpose, PolicyEntry, ProductDraft } from '@toprefs-customizer/contracts'
import { products, versions } from '../catalog/tables'

const created = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
const primary = () => uuid('id').primaryKey().default(sql`uuidv7()`)
export const draftRevisions = pgTable('product_draft_revisions', {
  product: uuid('product').notNull().references(() => products.id),
  revision: integer('revision').notNull(),
  version: uuid('version').notNull().references(() => versions.id),
  actor: integer('actor').notNull(),
  operation: uuid('operation').primaryKey(),
  inputDigest: text('input_digest').notNull(),
  draft: jsonb('draft').notNull().$type<ProductDraft>(),
  created: created(),
}, table => [unique().on(table.product, table.revision)])

export const draftAssets = pgTable('product_draft_assets', {
  id: primary(),
  product: uuid('product').notNull().references(() => products.id),
  actor: integer('actor').notNull(),
  purpose: text('purpose').notNull().$type<DraftPurpose>(),
  digest: text('digest').notNull(),
  created: created(),
})

export const policies = pgTable('editing_policy_versions', {
  id: primary(),
  scope: text('scope').notNull(),
  version: integer('version').notNull(),
  policy: jsonb('policy').$type<NonNullable<PolicyEntry['policy']>>(),
  actor: integer('actor').notNull(),
  created: created(),
}, table => [unique().on(table.scope, table.version)])
