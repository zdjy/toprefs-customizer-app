import { open, readFile } from 'node:fs/promises'
import path from 'node:path'
import type { operations } from '../database/schema'

export type Operation = typeof operations.$inferSelect
type Stage = 'intent' | 'confirmation'
export interface ControlStore {
  write(row: Operation, stage: Stage): Promise<void>
  matches(row: Operation, stage: Stage): Promise<boolean>
}

// 不创建目录：介质断开时必须失败。部分写入或内容冲突交人工处理，禁止覆盖。
export class CheckDirectory implements ControlStore {
  constructor(private readonly root: string) {}
  private file(row: Operation, stage: Stage) {
    return path.join(this.root, `${row.operationId}.${stage}`)
  }
  private payload(row: Operation, stage: Stage) {
    return JSON.stringify({ stage, operationId: row.operationId, targetId: row.targetId,
      action: row.action, version: row.expectedVersion + 1, createdAt: row.createdAt.toISOString() })
  }
  async write(row: Operation, stage: Stage) {
    const file = this.file(row, stage)
    let created = true
    const handle = await open(file, 'wx').catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'EEXIST') throw error
      created = false
      return open(file, 'r+')
    })
    try {
      if (created) await handle.writeFile(this.payload(row, stage))
      await handle.sync()
    } finally {
      await handle.close()
    }
    if (!await this.matches(row, stage)) throw new Error('control_record_mismatch')
  }
  async matches(row: Operation, stage: Stage) {
    return await readFile(this.file(row, stage), 'utf8') === this.payload(row, stage)
  }
}
