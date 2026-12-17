/**
 * 模拟夹具专用类型，对应 `fixtures/mock/*.json`。
 *
 * 仅供前端模拟适配层（`apps/web/src/api/mock/`）与测试使用，不代表已确认的业务接口契约；
 * 对应切片（T05 登录、T06/T07 保存与我的设计、T08/T09 导出）落地真实接口时以实际契约为准，
 * 届时把仍有效的字段迁移到正式契约，并移除不再使用的夹具类型。
 */
import type { ApiErrorCode } from './index'

/** 合成模板夹具：键为商品标识，值为服务端固定的合成编辑上下文。 */
export interface MockProductsFixture {
  contexts: Record<string, import('@toprefs-customizer/design-core').EditingContext>
}

export interface MockAccount {
  accountId: string
  displayName: string
}

export type MockSessionState =
  | { status: 'authenticated'; account: MockAccount }
  | { status: 'expired'; account: null }
  | { status: 'cancelled'; account: null }

/** 登录会话夹具：覆盖成功、过期与取消三种结果。 */
export interface MockSessionFixture {
  states: {
    authenticated: MockSessionState
    expired: MockSessionState
    cancelled: MockSessionState
  }
}

export type MockSaveState = 'unsaved' | 'dirty' | 'saving' | 'saved' | 'conflict' | 'unknown'

export interface MockDesignSummary {
  designId: string
  name: string
  productVersionId: string
  revision: number
  saveState: MockSaveState
  updatedAt: string
}

export interface MockTrashEntry {
  designId: string
  name: string
  deletedBy: 'customer' | 'admin'
  deletedAt: string
  /** 删除时刻起连续 30×24 小时的明确截止时间。 */
  expiresAt: string
}

export interface MockSaveSuccess {
  designId: string
  revision: number
  saveState: 'saved'
  savedAt: string
}

export interface MockErrorFixture {
  code: ApiErrorCode
  message: string
}

/** 保存与我的设计夹具：份数上限、设计列表、回收站与保存结果分支。 */
export interface MockDesignsFixture {
  limits: {
    maxDesignsPerAccount: number
    maxLayersPerRegion: number
    maxCharactersPerLayer: number
    trashRetentionDays: number
  }
  designs: MockDesignSummary[]
  trash: MockTrashEntry[]
  saveResults: {
    succeeded: MockSaveSuccess
    conflict: MockErrorFixture
    quotaExceeded: MockErrorFixture
  }
}

export type MockExportTaskStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled'

export interface MockDownloadEntry {
  name: string
  fileName: string
  contentType: string
}

export interface MockExportTask {
  taskId: string
  kind: 'effect-image' | 'production-zip'
  status: MockExportTaskStatus
  designId: string
  revision: number
  createdAt: string
  downloads?: MockDownloadEntry[]
  failureMessage?: string
}

export interface MockLowResolutionWarning {
  faceId: string
  regionId: string
  effectiveDpi: number
  level: 'warn' | 'strong'
}

/** 导出任务与下载夹具：各任务状态与低清提醒样例。 */
export interface MockExportsFixture {
  tasks: {
    queued: MockExportTask
    running: MockExportTask
    succeeded: MockExportTask
    failed: MockExportTask
    cancelled: MockExportTask
  }
  lowResolutionWarnings: MockLowResolutionWarning[]
}
