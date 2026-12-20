import { desc, inArray, sql } from 'drizzle-orm'
import type { EditingPolicy } from '@toprefs-customizer/design-core'
import type { DatabaseService } from '../database/database.service'
import { policies } from '../admin/draft-tables'

export async function currentPolicy(db: Pick<DatabaseService['db'], 'selectDistinctOn' | 'execute'>, owner: string | undefined, fallback: EditingPolicy) {
  await db.execute(sql`select pg_advisory_xact_lock_shared(hashtext('practice-limits'), 1)`)
  const rows = await db.selectDistinctOn([policies.scope]).from(policies)
    .where(inArray(policies.scope, owner ? ['default', owner] : ['default'])).orderBy(policies.scope, desc(policies.version))
  return rows.find(row => row.scope === owner)?.policy ?? rows.find(row => row.scope === 'default')?.policy ?? fallback
}
