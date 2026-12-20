import { sql } from 'drizzle-orm'
import { pgTable, uuid, text, boolean, integer, jsonb, unique, timestamp, index } from 'drizzle-orm/pg-core'
import type { MallItem, EditingContextResult } from '@toprefs-customizer/contracts'

const primary = () => uuid('id').primaryKey().default(sql`uuidv7()`)
export const products = pgTable('products', {
  id: primary(), source: text('source').notNull(), external: text('external').notNull(),
  listed: boolean('listed').notNull().default(true),
  availabilityRevision: integer('availability_revision').notNull().default(0),
}, table => [unique().on(table.source, table.external)])
export const variants = pgTable('product_variants', {
  id: primary(), product: uuid('product').notNull().references(() => products.id, { onDelete: 'restrict' }),
  external: text('external').notNull(), sku: text('sku'), practiceLabel: text('practice_label'),
}, table => [unique().on(table.product, table.external)])
export const versions = pgTable('product_versions', {
  id: primary(), product: uuid('product').notNull().references(() => products.id, { onDelete: 'restrict' }),
  digest: text('digest').notNull(), item: jsonb('item').notNull().$type<MallItem>(),
  templates: jsonb('templates').notNull().$type<Record<string, EditingContextResult>>(),
}, table => [unique().on(table.product, table.digest)])
export const published = pgTable('product_publications', {
  product: uuid('product').primaryKey().references(() => products.id, { onDelete: 'restrict' }),
  version: uuid('version').notNull().unique().references(() => versions.id, { onDelete: 'restrict' }),
})
export const contexts = pgTable('editing_contexts', {
  id: primary(), version: uuid('version').notNull().references(() => versions.id, { onDelete: 'restrict' }),
  variant: uuid('variant').references(() => variants.id, { onDelete: 'restrict' }),
  copyOwner: text('copy_owner'),
  copySource: uuid('copy_source'),
  openedFromCatalog: boolean('opened_from_catalog'),
  policy: jsonb('copy_policy').$type<EditingContextResult['policy']>(),
  created: timestamp('created', { withTimezone: true }).notNull().defaultNow(),
}, table => [index().on(table.version), index().on(table.variant)])
