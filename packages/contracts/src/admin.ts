import type { EditingContext } from '@toprefs-customizer/design-core'
import type { PrintRisk } from './index'

export type AdminAction = 'initialize' | 'grant' | 'revoke' | 'limits' | 'download' | 'draft' | 'asset' | 'preview' | 'policy' | 'check' | 'publish' | 'availability' | 'design'

export interface ProductAvailability {
  productId: string
  version: string
  listed: boolean
  availabilityRevision: number
}
export interface PublishedProduct extends ProductAvailability {
  id: string
  name: string
}
export interface AvailabilityRequest {
  listed: boolean
  expectedVersion: string
  expectedAvailabilityRevision: number
  operationId: string
  confirmed: true
}
export interface AvailabilityReceipt {
  operationId: string
  status: 'succeeded'
  version: string
  listed: boolean
  availabilityRevision: number
}
export type DraftPurpose = 'template' | 'region' | 'palette' | 'preview'
export interface DraftAsset {
  id: string
  purpose: DraftPurpose
  target: string
  digest: string
}
export interface ProductDraft {
  name: string
  style: string
  specifications: string[]
  display: 'all' | 'single'
  faces: EditingContext['product']['faces']
  palette: string[]
  assets: DraftAsset[]
}
export interface DraftSummary {
  id: string
  revision: number
  digest: string
  publishedVersion: string | null
  policy: EditingContext['policy']
}
export interface DraftDetail extends DraftSummary { draft: ProductDraft; publishedRevision?: number }
export interface DraftPreview extends DraftDetail {
  previewId: string
  status: 'ready'
  glyphs: import('@toprefs-customizer/design-core').OutlineGlyph[]
}
export interface PublicationCheck {
  checkId: string
  revision: number
  digest: string
  items: { label: string; status: 'passed' | 'checking' | 'failed' | 'expired' }[]
  checkedAt: string
  productId: string
  variants: { id: string; label: string }[]
  listed: boolean
  expectedVersion: string | null
  status: 'checking' | 'ready' | 'failed' | 'expired'
  reason?: string
  files: { key: string; name: string; digest: string }[]
  risks: PrintRisk[]
}
export interface PublicationRequest {
  operationId: string
  checkId: string
  revision: number
  digest: string
  expectedVersion: string | null
  confirmed: boolean
  listOnFirstPublish: boolean
}
export interface PublicationReceipt {
  operationId: string
  status: 'succeeded'
  version: string
  listed: boolean
  revision: number
}
export interface DraftList {
  items: (DraftSummary & { name: string })[]
  template: ProductDraft
  policy: EditingContext['policy']
}
export interface PolicyEntry {
  account: number | null
  version: number
  policy: EditingContext['policy'] | null
}
export type AdminOutcome = 'succeeded' | 'denied' | 'failed'
export interface AdminAccess {
  account: number
  role: 'owner' | 'administrator'
  version: number
}
export interface AdminAccount {
  pending?: AdminChange
  account: number
  role: AdminAccess['role'] | 'customer' | 'pending'
  version: number
  limit: number | null
}
export interface AdminChange {
  operationId: string
  account: number
  action: 'grant' | 'revoke'
  expectedVersion: number
}
export interface AdminRecord {
  actor: number
  target: string
  action: AdminAction
  outcome: AdminOutcome
  reason?: string | null
  correlation: string
  createdAt: string
}
