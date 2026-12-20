import type { TrashEntry, TrashReceipt } from '@toprefs-customizer/contracts'
import { objectValue, onlyFields } from '@toprefs-customizer/design-core'
import { request } from '../client'
import { headers, uuid } from './index'

export function trashApi(owner: string, version?: number) {
  const base = version === undefined ? '/v2/designs' : '/v2/admin/designs'
  const auth = headers(owner, version)
  return {
    async list(page: number, account: string) {
      const result = await request<{ items: TrashEntry[]; more: boolean; pending?: {
        key: string; action: 'trash' | 'restore'; id: string; generation: number; revision: number
      } }>(base + '/trash', {
        headers: auth, query: { page, account: account || undefined },
      })
      onlyFields(objectValue(result), ['items', 'more', 'pending'])
      if (!Array.isArray(result.items) || typeof result.more !== 'boolean') throw Error('回收站数据无效')
      if (result.pending) {
        const pending = result.pending
        onlyFields(objectValue(pending), ['key', 'id', 'action', 'generation', 'revision'])
        uuid(pending.key)
        uuid(pending.id)
        if (!['trash', 'restore'].includes(pending.action) || !Number.isSafeInteger(pending.revision) ||
          !Number.isSafeInteger(pending.generation)) throw Error('待核实操作无效')
      }
      for (const item of result.items) {
        onlyFields(objectValue(item), ['designId', 'designName', 'revision', 'generation', 'source', 'deletedAt', 'expiresAt',
          'used', 'limit', 'expired', 'canRestore', ...(version === undefined ? [] : ['account'])])
        uuid(item.designId)
        if (!Number.isSafeInteger(item.revision) || !Number.isSafeInteger(item.generation) ||
          !Number.isFinite(Date.parse(item.expiresAt)) || typeof item.canRestore !== 'boolean' ||
          !['customer', 'admin'].includes(item.source)) throw Error('回收站记录无效')
      }
      return result
    },
    lookup(key: string) {
      return request<TrashReceipt>(base + '/trash/operations/' + uuid(key), { headers: auth })
    },
    change(item: { id: string; generation: number; revision: number }, action: 'trash' | 'restore', key: string) {
      return request<TrashReceipt>(base + '/' + uuid(item.id) + '/' + action, {
        headers: { ...auth, 'Idempotency-Key': key }, method: 'POST',
        body: { generation: item.generation, revision: item.revision },
      })
    },
  }
}
