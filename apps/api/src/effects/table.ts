import { sql } from 'drizzle-orm'
import { pgTable, uuid, text, timestamp, jsonb, unique, index } from 'drizzle-orm/pg-core'
import type { EffectFile, ExportJob } from '@toprefs-customizer/contracts'
import { revisions } from '../designs/tables'

export const jobs = pgTable('effect_jobs', {
  id: uuid('id').primaryKey().default(sql`uuidv7()`),
  owner: text('owner').notNull(),
  operation: uuid('operation').notNull(),
  revisionId: uuid('revision_id').notNull().references(() => revisions.id),
  generator: text('generator').notNull(),
  production: jsonb('production').$type<{ requestDigest: string; revision: number; digest?: string }>(),
  font: text('font').notNull(),
  status: text('status').notNull().$type<ExportJob['status']>(),
  files: jsonb('files').notNull().$type<(EffectFile & { digest: string })[]>(),
  expires: timestamp('expires', { withTimezone: true }).notNull().default(sql`now() + interval '24 hours'`),
}, table => [unique().on(table.owner, table.operation), index().on(table.expires)])
