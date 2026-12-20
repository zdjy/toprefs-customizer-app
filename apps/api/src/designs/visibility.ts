import { and, eq, notInArray } from 'drizzle-orm'
import { practiceDirectory } from '../admin/access'
import type { ApiSettings } from '../config/settings'
import { CheckDirectory } from '../control/control.store'
import type { DatabaseService } from '../database/database.service'
import { activeDesign, designs, trashOperations } from './tables'

// 恢复后若核对介质缺失，普通读取和写入均暂停。未经历恢复的设计无需访问介质。
export async function visibleDesign(db: Pick<DatabaseService['db'], 'select'>, settings: ApiSettings, owner: string, id?: string) {
  const restored = await db.select({ operation: trashOperations }).from(trashOperations)
    .innerJoin(designs, and(eq(designs.id, trashOperations.targetId), eq(designs.trashGeneration, trashOperations.expectedVersion)))
    .where(and(activeDesign, eq(designs.owner, owner), id ? eq(designs.id, id) : undefined,
      eq(trashOperations.action, 'restore'), eq(trashOperations.phase, 'succeeded')))
  if (!restored.length) return activeDesign
  const store = settings.practiceAdmin ? new CheckDirectory(practiceDirectory(settings)) : null
  const blocked: string[] = []
  for (const { operation } of restored) {
    if (!store || !await store.matches(operation, 'intent').catch(() => false) ||
        !await store.matches(operation, 'confirmation').catch(() => false)) blocked.push(operation.targetId)
  }
  return blocked.length ? and(activeDesign, notInArray(designs.id, blocked)) : activeDesign
}
