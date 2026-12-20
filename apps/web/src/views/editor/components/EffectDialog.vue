<script setup lang="ts">
import { AlertCircle, AlertTriangle, CheckCircle2, Download, ImageDown, Loader2, X } from 'lucide-vue-next'
import { ConfirmDialog, LoadingBlock } from '@/components/ui/feedback'
import { computed, nextTick, ref, onBeforeUnmount } from 'vue'
import { checkPrint, printJob, downloadPrint } from '@/api/effects/production'
import type { ProductionRequest, ProductionJob, PrintCheck, EffectRequest, ExportJob } from '@toprefs-customizer/contracts'
import { Button } from '@/components/ui/button'
import type { useEditorStore } from '@/stores/editor'
import { ApiRequestError } from '@/api/client'
import { listDesigns, loadSavedDesign } from '@/api/designs/library'
import { adminDesign, type Operator } from '@/api/admin'
import { createEffect, getEffect, readEffect } from '@/api/effects'

type SavedTarget = { owner: string; designId: string; revision: number; name: string; spec?: string; previewUrl?: string }
const { editor, admin } = defineProps<{ admin?: Operator; editor?: ReturnType<typeof useEditorStore> }>()
const emit = defineEmits<{ denied: [owner: string]; stale: [] }>()
const selected = ref<SavedTarget>()
const attemptedTarget = ref<SavedTarget>()
const stale = ref(false)

function markReadOnly() {
  if (!editor) return
  editor.markUnavailable()
}

function denied(cause: unknown) {
  if (!selected.value || !(cause instanceof ApiRequestError) || ![401, 403].includes(cause.status ?? 0)) return false
  close()
  emit('denied', selected.value.owner)
  return true
}
const decision = ref<InstanceType<typeof ConfirmDialog>>()
const dialog = ref<HTMLDialogElement>()
const job = ref<ExportJob>()
let lastJob: ExportJob | undefined
const pending = ref(false)
const message = ref('')
const error = ref('')
let generation = 0
let owner = ''
let input: EffectRequest | undefined
let effectTarget: SavedTarget | undefined
let targetVerified = false
let timer: ReturnType<typeof setTimeout> | undefined
function close() {
  generation++
  clearTimeout(timer)
  pending.value = false
  dialog.value?.close()
}
onBeforeUnmount(close)
async function refresh(token: number) {
  if (!input || token !== generation) return
  try {
    const result = lastJob ? await readEffect(owner, lastJob, admin?.version) : await createEffect(owner, input, admin?.version)
    if (token !== generation) return
    lastJob = result
    job.value = result
    if (result.status === 'queued' || result.status === 'running') {
      message.value = result.status === 'queued' ? '等待生成…' : '正在生成各面和总览…'
      // At most two status requests per second while the dialog is open.
      timer = setTimeout(() => void refresh(token), 500)
      return
    }
    if (result.status === 'succeeded') message.value = `已生成第 ${result.revision} 版效果图`
    else {
      input = undefined
      error.value = '效果图未生成，请重试。已保存的设计仍可使用。'
      message.value = ''
    }
  } catch (cause) {
    if (token !== generation) return
    if (denied(cause)) return
    if (cause instanceof ApiRequestError && [404, 409].includes(cause.status ?? 0)) {
      input = undefined
      lastJob = undefined
    }
    error.value = '暂时无法确认任务，请核对登录账号和保存版本后重试。'
    message.value = ''
  }
  pending.value = false
}
function confirmSaved(revision: number) {
  return decision.value?.ask({
    title: '商品已下架',
    detail: '仅下载已保存的第 ' + revision + ' 版，当前未保存的修改不会包含在内。',
    accept: '下载已保存版本',
  })
}
const check = ref<PrintCheck>()
const production = ref(false)
const ready = ref(false)
let printTarget: SavedTarget | undefined
let printInput: ProductionRequest | undefined
let packageJob: ProductionJob | undefined
let printRetry = false

async function preparePrint(token: number, savedConfirmed = false) {
  const target = printTarget
  if (!target) return
  ready.value = false
  pending.value = true
  check.value = undefined
  message.value = '正在检查制版条件…'
  try {
    const result = await checkPrint(target.owner, target.designId, target.revision, packageJob?.jobId, admin?.version)
    if (token !== generation) return
    if (!result.listed) {
      markReadOnly()
      if (!savedConfirmed && !await confirmSaved(target.revision)) {
        if (token === generation) close()
        return
      }
      if (token !== generation) return
    }
    check.value = result
    message.value = result.risks.length ? '以下图片清晰度不足，印制后可能模糊。' : '制版检查通过'
    if (packageJob && !result.risks.length) ready.value = true
  } catch (cause) {
    if (token !== generation) return
    if (denied(cause)) return
    if (cause instanceof ApiRequestError && (cause.status === 404 || cause.status === 409)) resetPrint()
    error.value = cause instanceof ApiRequestError && cause.status === 400
      ? '请补齐模板尺寸和区域坐标后重试。' : '请核对保存版本和图片后重试。'
    message.value = ''
  } finally {
    if (token === generation) pending.value = false
  }
}

function resetPrint() {
  printInput = undefined
  packageJob = undefined
  ready.value = false
}

async function generatePrint(token: number) {
  if (!printTarget || token !== generation) return
  if (!printInput) {
    if (!check.value || check.value.expiresAt <= Date.now()) return preparePrint(token)
    printInput = { purpose: 'production', operationId: crypto.randomUUID(), designId: printTarget.designId,
      revision: printTarget.revision, checkId: check.value.checkId, confirmed: !check.value.listed || check.value.risks.length > 0 }
  }
  pending.value = true
  message.value = '正在生成制版资料…'
  try {
    const result = await printJob(printTarget.owner, printInput, packageJob?.jobId, admin?.version)
    if (token !== generation) return
    packageJob = result
    if (result.status === 'queued' || result.status === 'running') {
      timer = setTimeout(() => void generatePrint(token), 500)
      return
    }
    if (result.status !== 'succeeded') {
      resetPrint()
      message.value = ''
      error.value = '整包生成或校验失败，设计已保存，请重试。'
    } else {
      if (!check.value || check.value.expiresAt <= Date.now()) return preparePrint(token)
      message.value = '已生成第 ' + result.revision + ' 版制版资料'
      ready.value = true
    }
  } catch (cause) {
    if (token !== generation) return
    if (denied(cause)) return
    if (cause instanceof ApiRequestError && [400, 404, 409].includes(cause.status ?? 0)) resetPrint()
    error.value = '无法确认生成结果，请核对保存版本和当前任务后重试。'
    message.value = ''
  }
  pending.value = false
}

async function printAction() {
  if (pending.value || !printTarget) return
  const token = generation
  if (!check.value || check.value.expiresAt <= Date.now()) return preparePrint(token)
  if (!packageJob) return generatePrint(token)
  pending.value = true
  const receipt = check.value
  check.value = undefined
  ready.value = false
  try {
    const archive = await downloadPrint(printTarget.owner, packageJob.jobId, receipt, admin?.version)
    if (token !== generation) return
    saveBlob(archive, packageJob.files[0].name)
    message.value = '已发起下载。再次下载时将重新检查。'
  } catch (cause) {
    if (token !== generation) return
    if (denied(cause)) return
    if (cause instanceof ApiRequestError && (cause.status === 503 || cause.status === 404)) resetPrint()
    error.value = '下载中断或文件已失效，请重试。'
    message.value = ''
  } finally {
    if (token === generation) pending.value = false
  }
}

function saveBlob(blob: Blob, name: string) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(blob)
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 0)
}
async function open(kind: 'effect' | 'production', saved?: SavedTarget, resume = false) {
  if (!dialog.value || (pending.value && !(resume && dialog.value.open))) return false
  if (!resume) targetVerified = false
  selected.value = saved
  stale.value = false
  production.value = kind === 'production'
  if (!resume) printRetry = false
  check.value = undefined
  const confirmed = editor?.readOnly
  if (confirmed && (!editor.saved || !await confirmSaved(editor.saved))) return false
  const token = ++generation
  pending.value = true
  job.value = undefined
  error.value = ''
  message.value = resume ? '正在恢复原下载任务…' : '正在核对保存版本…'
  await nextTick()
  if (token !== generation || !dialog.value?.isConnected) return false
  if (!dialog.value.open) dialog.value.showModal()
  try {
    const result = saved ?? (resume ? production.value ? printTarget : effectTarget : await editor?.prepareExport())
    if (token !== generation) return false
    if (result === 'login') {
      close()
      return true
    }
    if (!result) {
      close()
      return false
    }
    const target = result
    attemptedTarget.value = target
    selected.value = target
    const current = admin ? await adminDesign(admin, target.designId) : await loadSavedDesign(target.designId, target.owner)
    const listing = admin ? current : resume ? (await listDesigns(target.owner)).find(item => item.id === target.designId) : undefined
    if (token !== generation) return false
    if (!current || (resume && (!listing || listing.revision < target.revision))) {
      if (editor) editor.saveMessage = '未能核对保存版本，请重试'
      close()
      return false
    }
    if (!resume && current.revision !== target.revision) {
      if (editor) {
        editor.saveMessage = '保存版本已变化，请核对设计后再下载。当前修改已保留。'
        close()
      } else {
        pending.value = false
        message.value = ''
        stale.value = true
        error.value = '保存版本已变化，请返回列表重新选择。'
        emit('stale')
      }
      return false
    }
    if (!resume && !printRetry && editor && 'contextId' in current && current.contextId !== editor.contextId) {
      if (editor) {
        editor.saveMessage = '保存版本已变化，请核对设计后再下载。当前修改已保留。'
        close()
      } else {
        pending.value = false
        message.value = ''
        stale.value = true
        error.value = '保存版本已变化，请返回列表重新选择。'
        emit('stale')
      }
      return false
    }
    const listed = listing?.listed ?? current.listed
    if (!listed) markReadOnly()
    if (!listed && !confirmed && !await confirmSaved(target.revision)) {
      close()
      return false
    }
    if (token !== generation) return false
    targetVerified = true
    if (production.value) {
      if (printTarget?.owner !== target.owner || printTarget.designId !== target.designId || printTarget.revision !== target.revision) resetPrint()
      printTarget = { ...target, name: resume ? target.name : current.designName }
      attemptedTarget.value = printTarget
      if (printInput && packageJob?.status !== 'succeeded') await generatePrint(token)
      else {
        printRetry = false
        await preparePrint(token, !listed)
      }
      return false
    }
    effectTarget = { ...target, name: resume ? target.name : current.designName }
    attemptedTarget.value = effectTarget
    const sameRequest = target.owner === owner && input?.designId === target.designId && input.revision === target.revision
    if (!sameRequest) {
      lastJob = undefined
      owner = target.owner
      input = { operationId: crypto.randomUUID(), purpose: 'effect', designId: target.designId, revision: target.revision }
    }
    await refresh(token)
  } catch (cause) {
    if (token !== generation || denied(cause)) return false
    if (editor) {
      close()
      editor.saveMessage = '未能核对保存版本，请重试'
    } else {
      pending.value = false
      message.value = ''
      error.value = '未能核对保存版本，请重试'
    }
  }
  return false
}
async function download(key: string) {
  if (pending.value || !job.value) return
  pending.value = true
  const token = generation
  let listingConfirmed = false
  try {
    if (selected.value) {
      const designs = admin ? [await adminDesign(admin, selected.value.designId)] : await listDesigns(selected.value.owner)
      if (token !== generation) return
      const current = designs.find(item => item.id === selected.value?.designId)
      if (!current || current.revision < job.value.revision) throw new ApiRequestError('not_found', '设计不可用', 404, null)
      if (!current.listed) {
        markReadOnly()
        if (!await confirmSaved(job.value.revision)) return
        if (token !== generation) return
        listingConfirmed = true
      }
    }
    const blob = await getEffect(owner, job.value, key, listingConfirmed, admin?.version)
    if (token !== generation) return
    saveBlob(blob, `effect-v${job.value.revision}-${key}.png`)
  } catch (cause) {
    if (token !== generation || denied(cause)) return
    error.value = '文件暂不可用，请核对账号后重试。'
    message.value = ''
  } finally {
    if (token === generation) pending.value = false
  }
}
function retry() {
  if (targetVerified && production.value && packageJob?.status === 'succeeded' && printTarget &&
      (!selected.value || (printTarget.designId === selected.value.designId && printTarget.revision === selected.value.revision))) {
    error.value = ''
    void preparePrint(++generation)
    return
  }
  const cachedTarget = production.value ? printTarget : effectTarget
  const targetMatches = Boolean(cachedTarget && selected.value && cachedTarget.owner === selected.value.owner &&
    cachedTarget.designId === selected.value.designId && cachedTarget.revision === selected.value.revision)
  const canResumeRequest = targetVerified && (production.value
    ? Boolean(targetMatches && printInput)
    : Boolean(targetMatches && input))
  const target = canResumeRequest ? cachedTarget : attemptedTarget.value
  if (!target) return
  printRetry = production.value && canResumeRequest && Boolean(packageJob)
  void open(production.value ? 'production' : 'effect', target, canResumeRequest || (!!admin && targetVerified && targetMatches))
}
const statusTone = computed<'ok' | 'warn' | 'busy' | 'neutral'>(() => {
  if (pending.value) return 'busy'
  if (check.value?.risks.length) return 'warn'
  if (ready.value || job.value?.status === 'succeeded' || message.value.includes('通过') || message.value.includes('已发起下载')) {
    return 'ok'
  }
  return 'neutral'
})

defineExpose({ open })
</script>

<template>
  <ConfirmDialog ref="decision" />
  <dialog
    ref="dialog"
    data-layer="dialog"
    aria-labelledby="effect-title"
    class="login-dialog m-auto max-h-[85dvh] w-11/12 max-w-md overflow-auto rounded-2xl border border-border bg-card p-5 text-card-foreground backdrop:bg-black/40"
    @click.self="close"
    @cancel.prevent="close"
  >
    <div class="flex items-start justify-between gap-3">
      <div class="min-w-0">
        <h2 id="effect-title" class="text-lg font-semibold tracking-tight text-foreground">
          {{ production ? '制版资料 ZIP（练习）' : '下载效果图' }}
        </h2>
      </div>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        aria-label="关闭弹窗"
        title="关闭"
        class="-mt-1.5 -mr-1.5 size-11 shrink-0 rounded-lg text-secondary-foreground hover:bg-secondary hover:text-foreground"
        @click="close"
      >
        <X class="size-4.5" aria-hidden="true" />
      </Button>
    </div>

    <div
      v-if="selected"
      class="mt-3 flex items-center gap-3 rounded-xl border border-border bg-secondary/60 p-2.5"
    >
      <div
        v-if="selected.previewUrl"
        class="studio-plinth-mini grid size-12 shrink-0 place-items-center overflow-hidden rounded-lg border border-border p-1"
      >
        <img
          :src="selected.previewUrl"
          alt=""
          width="44"
          height="44"
          class="studio-artwork size-full object-contain"
        />
      </div>
      <div class="min-w-0 flex-1">
        <div class="flex flex-wrap items-center gap-x-2 gap-y-1">
          <p v-if="!editor" class="min-w-0 truncate text-sm font-semibold text-foreground">
            {{ selected.name }}
          </p>
          <span class="shrink-0 rounded-md border border-border-strong bg-card px-1.5 py-0.5 text-xs font-medium tabular-nums text-foreground">
            {{ editor ? '下载目标：' : '' }}已保存的第 {{ selected.revision }} 版
          </span>
        </div>
        <p v-if="selected.spec" class="mt-1 truncate text-xs text-secondary-foreground">
          {{ selected.spec }}
        </p>
      </div>
    </div>

    <div
      v-if="production"
      class="mt-3 flex items-start gap-2 rounded-lg border border-warn-border bg-warn-soft px-3 py-2 text-xs text-warn"
    >
      <AlertTriangle class="mt-0.5 size-4 shrink-0" aria-hidden="true" />
      <p class="leading-relaxed font-medium">练习，禁止投产 · 供人工审稿制版，生产前需校色或打样。</p>
    </div>

    <ul
      v-if="check?.risks.length"
      class="mt-3 divide-y divide-border rounded-xl border border-warn-border bg-card text-sm"
    >
      <li v-for="(risk, index) in check.risks" :key="index" class="flex items-start justify-between gap-2.5 px-3 py-2.5">
        <div class="min-w-0">
          <p class="font-medium text-foreground">{{ risk.face }} · {{ risk.region }} · 图层 {{ risk.layer }}</p>
          <p class="mt-0.5 text-xs tabular-nums text-muted-foreground">
            有效清晰度 {{ Math.floor(risk.ppi * 10) / 10 }} PPI
          </p>
        </div>
        <span
          :class="[
            'inline-flex shrink-0 items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-semibold',
            risk.level === 'very-low'
              ? 'border-primary-border bg-primary-soft text-primary'
              : 'border-warn-border bg-warn-soft text-warn',
          ]"
        >
          <AlertCircle v-if="risk.level === 'very-low'" class="size-3.5" aria-hidden="true" />
          <AlertTriangle v-else class="size-3.5" aria-hidden="true" />
          {{ risk.level === 'very-low' ? '严重不足' : '清晰度不足' }}
        </span>
      </li>
    </ul>

    <div
      v-if="message"
      role="status"
      :class="[
        'mt-3 flex items-start gap-2 rounded-lg border px-3 py-2.5 text-sm',
        statusTone === 'ok'
          ? 'border-ok-border bg-ok-soft text-ok'
          : statusTone === 'warn'
            ? 'border-warn-border bg-warn-soft text-warn'
            : 'border-border bg-secondary text-secondary-foreground',
      ]"
    >
      <CheckCircle2 v-if="statusTone === 'ok'" class="mt-0.5 size-4 shrink-0" aria-hidden="true" />
      <AlertTriangle v-else-if="statusTone === 'warn'" class="mt-0.5 size-4 shrink-0" aria-hidden="true" />
      <Loader2 v-else-if="statusTone === 'busy'" class="mt-0.5 size-4 shrink-0 motion-safe:animate-spin" aria-hidden="true" />
      <span class="min-w-0 font-medium">{{ message }}</span>
    </div>
    <p v-else role="status" class="sr-only" />

    <LoadingBlock :busy="pending && job?.status !== 'succeeded'" class="mt-3" />

    <div
      v-if="error"
      role="alert"
      class="mt-3 flex items-start gap-2 rounded-lg border border-primary-border bg-primary-soft px-3 py-2.5 text-sm text-primary"
    >
      <AlertCircle class="mt-0.5 size-4 shrink-0" aria-hidden="true" />
      <span class="min-w-0 font-medium">{{ error }}</span>
    </div>

    <div v-if="job?.status === 'succeeded' && !error" class="mt-3 divide-y divide-border rounded-xl border border-border">
      <div v-for="file in job.files" :key="file.key" class="flex items-center justify-between gap-3 px-3 py-2.5">
        <div class="flex min-w-0 items-center gap-2.5">
          <div class="grid size-9 shrink-0 place-items-center rounded-lg bg-secondary text-secondary-foreground">
            <ImageDown class="size-4" aria-hidden="true" />
          </div>
          <div class="min-w-0">
            <p class="truncate text-sm font-medium text-foreground">{{ file.name }}</p>
            <p class="text-xs tabular-nums text-muted-foreground">PNG · {{ file.width }} × {{ file.height }}</p>
          </div>
        </div>
        <Button :aria-label="'下载' + file.name" :disabled="pending" variant="outline" class="min-h-11 shrink-0 gap-1.5 px-3" @click="download(file.key)">
          <Download class="size-3.5" aria-hidden="true" />
          下载
        </Button>
      </div>
    </div>

    <div class="mt-5 flex flex-wrap justify-end gap-2 border-t border-border pt-4">
      <Button variant="ghost" class="min-h-11" @click="close">{{ editor ? '返回编辑' : '返回列表' }}</Button>
      <Button v-if="error && !stale" class="min-h-11" @click="retry">重试</Button>
      <Button v-else-if="!error && production && !pending" class="min-h-11" @click="printAction">
        <template v-if="ready">下载制版 ZIP</template>
        <template v-else-if="!check">重新检查</template>
        <template v-else-if="check.risks.length">确认风险并继续</template>
        <template v-else>生成制版 ZIP</template>
      </Button>
    </div>
  </dialog>
</template>
