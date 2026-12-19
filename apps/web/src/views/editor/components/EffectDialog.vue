<script setup lang="ts">
import { ConfirmDialog, LoadingBlock } from '@/components/ui/feedback'
import { nextTick, ref, onBeforeUnmount } from 'vue'
import { checkPrint, printJob, downloadPrint } from '@/api/effects/production'
import type { ProductionRequest, ProductionJob, PrintCheck, EffectRequest, ExportJob } from '@toprefs-customizer/contracts'
import { Button } from '@/components/ui/button'
import type { useEditorStore } from '@/stores/editor'
import { ApiRequestError } from '@/api/client'
import { listDesigns, loadSavedDesign } from '@/api/designs/library'
import { createEffect, getEffect, readEffect } from '@/api/effects'

type SavedTarget = { owner: string; designId: string; revision: number; name: string }
const { editor } = defineProps<{ editor?: ReturnType<typeof useEditorStore> }>()
const emit = defineEmits<{ denied: [owner: string]; stale: [] }>()
const selected = ref<SavedTarget>()
const attemptedTarget = ref<SavedTarget>()
const stale = ref(false)

function markReadOnly() {
  if (!editor) return
  editor.readOnly = true
  editor.saveMessage = '商品已下架，仅可查看'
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
    const result = lastJob ? await readEffect(owner, lastJob) : await createEffect(owner, input)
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
    const result = await checkPrint(target.owner, target.designId, target.revision, packageJob?.jobId)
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
    const result = await printJob(printTarget.owner, printInput, packageJob?.jobId)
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
    const archive = await downloadPrint(printTarget.owner, packageJob.jobId, receipt)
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
    const current = await loadSavedDesign(target.designId, target.owner)
    const listing = resume ? (await listDesigns(target.owner)).find(item => item.id === target.designId) : undefined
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
    if (!resume && !printRetry && editor && current.contextId !== editor.contextId) {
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
      const designs = await listDesigns(selected.value.owner)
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
    const blob = await getEffect(owner, job.value, key, listingConfirmed)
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
  void open(production.value ? 'production' : 'effect', target, canResumeRequest)
}
defineExpose({ open })
</script>

<template>
  <ConfirmDialog ref="decision" />
  <dialog data-layer="dialog" ref="dialog" aria-labelledby="effect-title" class="m-auto max-h-[85dvh] w-11/12 max-w-md overflow-auto rounded-xl border bg-card p-5 text-card-foreground backdrop:bg-black/40" @cancel.prevent="close">
    <h2 id="effect-title" class="text-lg font-semibold">{{ production ? '制版资料 ZIP（练习）' : '下载效果图' }}</h2>
    <p v-if="selected" class="mt-2 text-sm wrap-anywhere">{{ editor ? '下载目标：' : selected.name + ' · ' }}已保存的第 {{ selected.revision }} 版</p>
    <p v-if="production" class="my-2 text-sm">练习，禁止投产</p>
    <ul v-if="check?.risks.length" class="divide-y text-sm">
      <li v-for="(risk, index) in check.risks" :key="index" class="py-2">
        {{ risk.face }} · {{ risk.region }} · 图层 {{ risk.layer }}
        <p :class="risk.level === 'very-low' ? 'font-semibold text-destructive' : 'text-muted-foreground'">
          {{ risk.level === 'very-low' ? '严重不足' : '清晰度不足' }} · {{ Math.floor(risk.ppi * 10) / 10 }} PPI
        </p>
      </li>
    </ul>
    <p role="status" class="my-3 text-sm text-muted-foreground">{{ message }}</p>
    <LoadingBlock :busy="pending && job?.status !== 'succeeded'" />
    <p v-if="error" role="alert" class="my-3 text-sm">{{ error }}</p>
    <div v-if="job?.status === 'succeeded' && !error" class="divide-y">
      <div v-for="file in job.files" :key="file.key" class="flex items-center justify-between gap-3 py-2">
        <div><p class="font-medium">{{ file.name }}</p><p class="text-xs text-muted-foreground">PNG · {{ file.width }} × {{ file.height }}</p></div>
        <Button :aria-label="'下载' + file.name" :disabled="pending" variant="outline" class="min-h-11" @click="download(file.key)">下载</Button>
      </div>
    </div>
    <div class="mt-4 flex justify-end gap-2">
      <Button variant="ghost" @click="close">{{ editor ? '返回编辑' : '返回列表' }}</Button>
      <Button v-if="error && !stale" @click="retry">重试</Button>
      <Button v-else-if="!error && production && !pending" @click="printAction">
        <template v-if="ready">下载制版 ZIP</template>
        <template v-else-if="!check">重新检查</template>
        <template v-else-if="check.risks.length">确认风险并继续</template>
        <template v-else>生成制版 ZIP</template>
      </Button>
    </div>
  </dialog>
</template>
