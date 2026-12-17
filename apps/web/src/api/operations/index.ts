import type { ControlRequest } from '@toprefs-customizer/contracts'
import { request } from '../client'
import { parseReceipt } from './parse'

const endpoint = '/v1/technical/control-records'
export async function submitCheck(input: ControlRequest) {
  return parseReceipt(await request<unknown>(endpoint, { method: 'POST', body: { ...input } }), input.operationId)
}
export async function lookupCheck(id: string) {
  return parseReceipt(await request<unknown>(`${endpoint}/${encodeURIComponent(id)}`), id)
}
