import type { ControlReceipt } from '@toprefs-customizer/contracts'

export function parseReceipt(value: unknown, operationId: string): ControlReceipt {
  if (value && typeof value === 'object' && 'operationId' in value && value.operationId === operationId && 'status' in value) {
    const { status } = value
    if (status === 'pending' || status === 'succeeded' || status === 'failed' || status === 'unknown') {
      return { operationId, status }
    }
  }
  throw new Error('回执与操作不匹配')
}
