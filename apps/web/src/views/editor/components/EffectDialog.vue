<script setup lang="ts">
import { ConfirmDialog, LoadingBlock } from '@/components/ui/feedback'
import { nextTick, ref, onBeforeUnmount } from 'vue'
import type { EffectRequest, ExportJob } from '@toprefs-customizer/contracts'
import { Button } from '@/components/ui/button'
import { useEditorStore } from '@/stores/editor'
import { ApiRequestError } from '@/api/client'
import { loadSavedDesign } from '@/api/designs/library'
import { createEffect, getEffect, readEffect } from '@/api/effects'

const editor = useEditorStore()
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
    if (cause instanceof ApiRequestError && cause.status === 404) input = undefined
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
async function open() {
  if (pending.value || !dialog.value) return false
  const confirmed = editor.readOnly
  if (confirmed && (!editor.saved || !await confirmSaved(editor.saved))) return false
  const token = ++generation
  pending.value = true
  job.value = undefined
  error.value = ''
  message.value = '正在核对保存版本…'
  await nextTick()
  if (token !== generation || !dialog.value?.isConnected) return false
  dialog.value.showModal()
  try {
    const target = await editor.prepareEffect()
    if (token !== generation) return false
    if (!target || target === 'login') {
      close()
      return target === 'login'
    }
    const current = await loadSavedDesign(target.designId, target.owner)
    if (token !== generation) return false
    if (current.revision !== target.revision || current.contextId !== editor.contextId) {
      editor.saveMessage = '保存版本已变化，请核对设计后再下载。当前修改已保留。'
      close()
      return false
    }
    if (!current.listed) {
      editor.readOnly = true
      editor.saveMessage = '商品已下架，仅可查看'
    }
    if (!current.listed && !confirmed && !await confirmSaved(target.revision)) {
      close()
      return false
    }
    if (token !== generation) return false
    const sameRequest = target.owner === owner && input?.designId === target.designId && input.revision === target.revision
    if (!sameRequest) {
      lastJob = undefined
      owner = target.owner
      input = { operationId: crypto.randomUUID(), purpose: 'effect', designId: target.designId, revision: target.revision }
    }
    await refresh(token)
  } catch {
    if (token === generation) {
      close()
      editor.saveMessage = '未能核对保存版本，请重试'
    }
  }
  return false
}
async function download(key: string) {
  if (pending.value || !job.value) return
  pending.value = true
  const token = generation
  try {
    const blob = await getEffect(owner, job.value, key)
    if (token !== generation) return
    const link = document.createElement('a')
    link.href = URL.createObjectURL(blob)
    link.download = `effect-v${job.value.revision}-${key}.png`
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 0)
  } catch {
    if (token !== generation) return
    error.value = '文件暂不可用，请核对账号后重试。'
    message.value = ''
  } finally {
    if (token === generation) pending.value = false
  }
}
function retry() {
  close()
  void open()
}
defineExpose({ open })
</script>

<template>
  <ConfirmDialog ref="decision" />
  <dialog data-layer="dialog" ref="dialog" aria-labelledby="effect-title" class="m-auto max-h-[85dvh] w-11/12 max-w-md overflow-auto rounded-xl border bg-card p-5 text-card-foreground backdrop:bg-black/40" @cancel.prevent="close">
    <h2 id="effect-title" class="text-lg font-semibold">下载效果图</h2>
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
      <Button variant="ghost" @click="close">返回编辑</Button>
      <Button v-if="error" @click="retry">重试</Button>
    </div>
  </dialog>
</template>
