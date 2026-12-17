import { objectValue } from '@toprefs-customizer/design-core'
import type { Membership } from '@toprefs-customizer/contracts'
import { externalId } from '../catalog/adapter'

function display(input: unknown) {
  if (typeof input !== 'string') return ''
  const name = input.trim()
  if (name.length > 100 || /[@\r\n]/.test(name)) return ''
  const digits = name.replace(/[^0-9]/g, '')
  if (digits.length >= 7) return ''
  return name
}

export function membership(input: unknown): Membership | null {
  if (input == null) return null
  const row = objectValue(input)
  const label = display(row.label)
  const { active, expiresOn } = row
  if (!label || typeof active !== 'boolean') throw new Error('会籍资料无效')
  if (expiresOn !== null) {
    if (typeof expiresOn !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(expiresOn) ||
        !Number.isFinite(Date.parse(expiresOn)) || new Date(expiresOn).toISOString().slice(0, 10) !== expiresOn) {
      throw new Error('会籍日期无效')
    }
  }
  return { label, active, expiresOn }
}

export function profile(input: unknown, source: 'mock' | 'tmart') {
  const row = objectValue(input)
  const externalUserId = source === 'tmart' ? externalId(row.id) : row.id
  if (typeof externalUserId !== 'string' || !/^[a-z0-9-]{1,32}$/.test(externalUserId)) throw new Error('用户编号无效')
  const name = display(row.displayName) || display(row.username) || '商城用户'
  return { source, externalUserId, name, membership: membership(row.membership) }
}
