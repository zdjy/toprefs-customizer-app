import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common'
import type { IncomingHttpHeaders } from 'node:http'
import { randomUUID } from 'node:crypto'
import { desc, eq, sql } from 'drizzle-orm'
import type { PolicyEntry } from '@toprefs-customizer/contracts'
import { SYNTHETIC_CONTEXT } from '../products/synthetic-products'
import { practiceAccounts } from './access'
import { DraftService } from './drafts'
import { fields, revisionNumber } from './draft-input'
import { policies } from './draft-tables'

function inputPolicy(value: unknown) {
  const row = fields(value, ['maxLayersPerRegion', 'maxCharactersPerLayer'])
  const maxLayersPerRegion = revisionNumber(row.maxLayersPerRegion)
  const maxCharactersPerLayer = revisionNumber(row.maxCharactersPerLayer)
  if (maxLayersPerRegion > 20 || maxCharactersPerLayer > 100) throw new BadRequestException()
  return { id: randomUUID(), maxLayersPerRegion, maxCharactersPerLayer }
}

@Injectable()
export class PolicyService {
  constructor(private readonly drafts: DraftService) {}

  list(headers: IncomingHttpHeaders) {
    return this.drafts.transact(headers, null, async tx => {
      const users = await practiceAccounts(tx)
      const rows = await tx.selectDistinctOn([policies.scope]).from(policies).orderBy(policies.scope, desc(policies.version))
      const entry = (account: number | null, scope: string): PolicyEntry => {
        const row = rows.find(item => item.scope === scope)
        return { account, version: row?.version ?? 0, policy: row?.policy ?? (account === null ? SYNTHETIC_CONTEXT.policy : null) }
      }
      return { items: [entry(null, 'default'), ...users.map(user => entry(user.account, 'mock:' + user.legacy))] }
    })
  }

  update(headers: IncomingHttpHeaders, body: unknown) {
    return this.drafts.transact(headers, 'policy', async (tx, actor, audit) => {
      const raw = fields(body, ['account', 'expectedVersion', 'policy'])
      const account = raw.account === null ? null : revisionNumber(raw.account)
      const expected = revisionNumber(raw.expectedVersion, 0)
      const user = (await practiceAccounts(tx)).find(item => item.account === account)
      if (account !== null && !user) throw new NotFoundException()
      const scope = user ? 'mock:' + user.legacy : 'default'
      audit.target = String(account ?? 'default')
      const policy = account !== null && raw.policy === null ? null : inputPolicy(raw.policy)
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('practice-limits'), 1)`)
      const [last] = await tx.select().from(policies).where(eq(policies.scope, scope)).orderBy(desc(policies.version)).limit(1)
      if ((last?.version ?? 0) !== expected) throw new ConflictException()
      const prior = last?.policy ?? (user ? null : SYNTHETIC_CONTEXT.policy)
      if (prior?.maxLayersPerRegion === policy?.maxLayersPerRegion && prior?.maxCharactersPerLayer === policy?.maxCharactersPerLayer) {
        return { account, version: expected, policy: prior }
      }
      const version = expected + 1
      await tx.insert(policies).values({ actor, scope, version, policy })
      return { account, version, policy }
    })
  }
}
