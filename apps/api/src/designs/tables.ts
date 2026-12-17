import { sql } from 'drizzle-orm'
import { pgTable, uuid, text, integer, timestamp, jsonb, unique, index } from 'drizzle-orm/pg-core'
import type { EditorDocument } from '@toprefs-customizer/design-core'
import { contexts } from '../catalog/tables'

const primary = () => uuid('id').primaryKey().default(sql`uuidv7()`)
export const designs = pgTable('designs', {
  id: primary(), owner: text('owner').notNull(),
  context: uuid('context').notNull().unique().references(() => contexts.id, { onDelete: 'restrict' }),
  revision: integer('revision').notNull(),
  designName: text('design_name'),
  updated: timestamp('updated', { withTimezone: true }).defaultNow().notNull(),
}, table => [index().on(table.owner, table.updated)])

export const revisions = pgTable('design_revisions', {
  id: primary(), owner: text('owner').notNull(),
  design: uuid('design').notNull().references(() => designs.id, { onDelete: 'restrict' }),
  revision: integer('revision').notNull(), document: jsonb('document').notNull().$type<EditorDocument>(),
  operation: uuid('operation').notNull(), digest: text('digest').notNull(),
}, table => [unique().on(table.design, table.revision), unique().on(table.owner, table.operation)])

export const assets = pgTable('design_assets', {
  id: primary(), owner: text('owner').notNull(), local: uuid('local').notNull(),
  digest: text('digest').notNull(), mime: text('mime').notNull(),
  created: timestamp('created', { withTimezone: true }).defaultNow().notNull(),
}, table => [unique().on(table.owner, table.local), index().on(table.created)])

export const references = pgTable('design_asset_links', {
  id: primary(),
  revision: uuid('revision').notNull().references(() => revisions.id, { onDelete: 'restrict' }),
  asset: uuid('asset').notNull().references(() => assets.id, { onDelete: 'restrict' }),
}, table => [unique().on(table.revision, table.asset), index().on(table.asset)])
