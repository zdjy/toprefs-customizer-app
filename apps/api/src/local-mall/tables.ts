import { sql } from 'drizzle-orm'
import { boolean, index, integer, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import type { Membership } from '@toprefs-customizer/contracts'

export const accounts = pgTable('local_mall_accounts', {
  key: uuid('key').primaryKey().default(sql`uuidv7()`),
  id: integer('external_id').notNull().unique(),
  legacy: text('legacy_id').notNull().unique(),
  username: text('username').notNull().unique(),
  email: text('email').notNull().unique(),
  verifiedPhone: text('verified_phone').notNull().unique(),
  displayName: text('display_name'),
  membership: jsonb('membership').$type<Membership>(),
  enabled: boolean('enabled').notNull(),
  salt: text('salt').notNull(),
  passwordHash: text('password_hash').notNull(),
  failures: integer('failures').notNull().default(0),
  blockedUntil: timestamp('blocked_until', { withTimezone: true }),
})

export const grants = pgTable('local_mall_grants', {
  key: uuid('key').primaryKey().default(sql`uuidv7()`),
  account: integer('account').notNull().references(() => accounts.id, { onDelete: 'restrict' }),
  digest: text('digest').notNull().unique(),
  expires: timestamp('expires', { withTimezone: true }).notNull(),
}, t => [index().on(t.expires)])
