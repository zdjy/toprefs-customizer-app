<script setup lang="ts">
import { ApiRequestError } from '@/api/client'
import { ActionPicker, BusyButton, ConfirmDialog, LoadingBlock } from '@/components/ui/feedback'
import ProductSwitch from './components/ProductSwitch.vue'
import DesignLibraryDialog from './components/DesignLibraryDialog.vue'
import EffectDialog from './components/EffectDialog.vue'
import LoginForm from '../mall/LoginForm.vue'
import { useMallSession } from '../mall/useMallSession'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { onBeforeRouteUpdate, onBeforeRouteLeave, useRoute, RouterLink } from 'vue-router'
import { useEditorStore } from '@/stores/editor'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { ArrowLeft, ChevronDown, Download, ImageDown, FileDown, FolderOpen, ImagePlus, Layers, RotateCw, Save, SlidersHorizontal, Type, X } from 'lucide-vue-next'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { readSession } from '@/api/session'
import RegionCanvas from './components/RegionCanvas.vue'
import ToolPanel from './components/ToolPanel.vue'
import PropertyPanel from './components/PropertyPanel.vue'
import ViewTabs from './components/ViewTabs.vue'

import MallAccount from '../mall/MallAccount.vue'
const account = ref<InstanceType<typeof MallAccount>>()
const route = useRoute()
const fromDesigns = route.name === 'saved-design'
const editor = useEditorStore()
const returnLabel = computed(() => {
  if (fromDesigns) return '返回我的设计'
  return editor.selection ? '返回商品' : '返回模板'
})
const customer = useMallSession()
const decision = ref<InstanceType<typeof ConfirmDialog>>()
const nameDialog = ref<HTMLDialogElement>()
const proposedName = ref('')
const renameError = ref('')
function editName() {
  proposedName.value = editor.designName
  renameError.value = ''
  nameDialog.value?.showModal()
}
function applyName() {
  if (editor.rename(proposedName.value)) nameDialog.value?.close()
  else renameError.value = '请先核对保存结果和名称，再改名。'
}
const conflictDialog = ref<HTMLDialogElement>()
const resolving = ref(false)
watch(() => editor.conflict, active => {
  if (active) conflictDialog.value?.showModal()
  else conflictDialog.value?.close()
})
async function reloadLatest() {
  if (resolving.value || !await decision.value?.ask({
    title: '加载最新保存的设计？', detail: '本地修改将被替换，此操作无法撤销。', accept: '放弃并加载',
  })) return
  if (!editor.conflict || editor.saving) return
  const id = editor.designId
  resolving.value = true
  try {
    await editor.reopen(id, editor.owner, () => editor.conflict && editor.designId === id)
    mobilePanel.value = null
  } catch {
    editor.saveMessage = '未能加载最新版本，本地修改已保留，请核对原账号。'
  } finally {
    resolving.value = false
  }
}
const library = ref<InstanceType<typeof DesignLibraryDialog>>()
const signIn = ref<HTMLDialogElement>()
const signInVisible = ref(false)
let signInTrigger: HTMLElement | null = null
const effect = ref<InstanceType<typeof EffectDialog>>()
const productSwitch = ref<InstanceType<typeof ProductSwitch>>()
const requested = ref<'save' | 'library' | 'effect' | 'production' | 'switch'>('save')
const signInContext = computed(() => {
  switch (requested.value) {
    case 'switch': return '登录后继续保存并换款，当前编辑内容已保留在本页。'
    case 'library': return '登录后打开「我的设计」，当前编辑内容已保留在本页。'
    case 'effect': return '登录后继续下载效果图，当前图文与配色已保留在本页。'
    case 'production': return '登录后继续下载制版资料，当前图文与配色已保留在本页。'
    default: return '登录后继续保存设计，当前图文与配色已保留在本页。'
  }
})
let libraryRequest = 0
async function openSignIn(source?: EventTarget | null): Promise<void> {
  if (signInVisible.value) return
  customer.clearFeedback()
  signInTrigger = source instanceof HTMLElement ? source : (document.activeElement instanceof HTMLElement ? document.activeElement : null)
  signInVisible.value = true
  await nextTick()
  signIn.value?.showModal()
  const authenticated = await customer.refresh()
  if (authenticated && signInVisible.value && signIn.value?.open && customer.failureKind.value !== 'account_switched') {
    afterSignIn()
  }
}
function cancelSignIn(): void {
  customer.cancel()
  signInVisible.value = false
  signIn.value?.close()
  const target = signInTrigger
  signInTrigger = null
  void nextTick(() => {
    if (target?.isConnected) target.focus({ preventScroll: true })
  })
}
async function customerAction(kind: 'save' | 'library' | 'effect' | 'production', source?: EventTarget | null): Promise<void> {
  if (editor.saving || library.value?.busy) return
  requested.value = kind
  if (kind === 'effect' || kind === 'production') {
    if (!await effect.value?.open(kind)) return
  } else if (kind === 'save') {
    if (!await editor.save()) return
  } else {
    if (!editor.confirmPanel()) return
    if (!await library.value?.open(source instanceof HTMLElement ? source : null)) return
  }
  await openSignIn(source)
}
function afterSignIn(): void {
  if (!signIn.value?.open) return
  signInVisible.value = false
  signInTrigger = null
  signIn.value.close()
  if (requested.value === 'switch') productSwitch.value?.resume()
  else void customerAction(requested.value)
}
async function handleLibraryOpened(action: 'open' | 'copy' | 'rename'): Promise<void> {
  if (action === 'rename') editName()
  tab.value = editor.readOnly ? 'preview' : 'edit'
  mobilePanel.value = null
  await customer.refresh()
}
async function reloginFor(kind: 'library' | 'switch'): Promise<void> {
  requested.value = kind
  await openSignIn()
}
onBeforeUnmount(() => { libraryRequest++ })
const tab = ref<'edit' | 'preview'>('edit')
const currentTab = computed({
  get: () => tab.value,
  set: (next: 'edit' | 'preview') => {
    if (next === 'edit' || editor.confirmPanel()) tab.value = next
  },
})
const mobilePanel = ref<'tools' | 'properties' | null>(null)
const advanced = ref(false)
const workspace = ref<HTMLElement>()
const productInfo = ref<HTMLDialogElement>()
const imagePicker = ref<HTMLDialogElement>()
const imageInput = ref<HTMLInputElement>()
const propertyBody = ref<HTMLElement>()
const sideBySide = ref(false)
const variantLabel = computed(() => selectionParts.value.slice(2).join(' · '))

watch(() => editor.selectedId, id => {
  advanced.value = false
  if (!id && mobilePanel.value === 'properties') mobilePanel.value = null
  if (propertyBody.value && !wide.value) propertyBody.value.scrollTop = 0
})
function fitViewport(): void {
  const viewport = window.visualViewport
  if (viewport && viewport.scale !== 1) return
  const height = viewport?.height ?? window.innerHeight
  workspace.value?.style.setProperty('--editor-height', `${height}px`)
  // Leave room for the canvas controls and a usable form side by side.
  sideBySide.value = !wide.value && window.innerWidth >= 560 && window.innerHeight <= 540
  const input = document.activeElement
  if (input instanceof HTMLInputElement || input instanceof HTMLTextAreaElement) {
    input.scrollIntoView({ block: 'nearest' })
  }
}
function addMobileText(): void {
  const previous = editor.selectedId
  editor.addText()
  if (editor.selectedId !== previous) pickOnCanvas()
}
async function addMobileImage(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  input.value = ''
  imagePicker.value?.close()
  const previous = editor.selectedId
  await editor.addImage(file)
  if (!editor.error && editor.selected?.kind === 'image' && previous !== editor.selectedId) pickOnCanvas()
}
const face = computed(() => editor.context?.product.faces.find(value => value.regions.some(region => region.id === editor.regionId)))
// 桌面把设计面、区域并入顶栏；窄屏仍与「编辑 / 平面效果」同排。
// 用 resize 重新求值，不依赖 MediaQueryList 的 change 事件（设备模拟下不会触发）。
const wide = ref(false)
function syncWide(): void {
  wide.value = window.matchMedia('(min-width: 1024px)').matches
  fitViewport()
}
const selectionParts = computed(() => editor.selection ? editor.selection.split(' · ') : [])
watch(() => editor.readOnly, (locked, previous) => {
  if (locked) {
    nameDialog.value?.close()
    conflictDialog.value?.close()
    imagePicker.value?.close()
    mobilePanel.value = null
  } else if (previous) tab.value = 'edit'
})
const productName = computed(() => selectionParts.value[0] ?? (fromDesigns ? '我的设计' : '游客练习'))
const statusText = computed(() => {
  let state = editor.saved ? '已保存' : '尚未保存'
  if (editor.changed) state = '未保存更改'
  if (editor.listingUnknown) return '商品状态待核实'
  if (editor.readOnly) return editor.changed ? '已下架 · 有未保存更改' : '已下架 · 仅可查看'
  return state
})
const actions = ['保存设计', '下载效果图', '下载制版资料'] as const
const downloadActions = ['下载效果图', '下载制版资料'] as const
const loginDialog = ref<HTMLDialogElement | null>(null)
const action = ref<typeof actions[number]>()
const notice = ref('')
let pending: AbortController | undefined
let trigger: HTMLElement | null = null

function cancelCheck(): void {
  pending?.abort()
  pending = undefined
}

function returnToEditor(): void {
  cancelCheck()
  loginDialog.value?.close()
  trigger?.focus()
  trigger = null
  action.value = undefined
}

async function checkLogin(label: typeof actions[number], source: EventTarget | null): Promise<void> {
  if (!editor.readOnly && !editor.confirmPanel()) return
  if ((label === '下载效果图' || label === '下载制版资料') && editor.contextId) {
    await customerAction(label === '下载效果图' ? 'effect' : 'production', source)
    return
  }
  if (label === '保存设计' && editor.contextId) {
    await customerAction('save', source)
    return
  }
  if (account.value) {
    void account.value.show(label, source instanceof HTMLElement ? source : null)
    return
  }
  const dialog = loginDialog.value
  if (!dialog || dialog.open || !editor.context || editor.busy) return
  // 下载项在菜单里，菜单关闭后元素不可见，焦点回到「下载」按钮。
  trigger = source instanceof HTMLElement ? source : null
  action.value = label
  notice.value = '正在检查商城登录状态…'
  dialog.showModal()
  const check = new AbortController()
  pending = check
  // ofetch 在调用方传入 signal 时不设置默认超时，沿用客户端 15 秒的等待上限。
  const timeout = window.setTimeout(() => check.abort(), 15_000)
  try {
    const session = await readSession(check.signal)
    if (pending === check && session.status === 'unavailable') {
      notice.value = '商城登录暂不可用'
    }
  } catch {
    if (pending === check) {
      notice.value = check.signal.aborted ? '检查登录状态超时，请稍后重试。' : '暂时无法确认登录状态，请稍后重试。'
    }
  } finally {
    window.clearTimeout(timeout)
    if (pending === check) pending = undefined
  }
}

onBeforeUnmount(cancelCheck)

// Only direct canvas picks and successful additions open properties. List selection stays in layers.
function pickOnCanvas(): void {
  if (!wide.value && editor.selected) mobilePanel.value = 'properties'
}
function toggleLayers(): void {
  if (editor.confirmPanel()) mobilePanel.value = mobilePanel.value === 'tools' ? null : 'tools'
}
function chooseRegion(event: Event): void {
  const field = event.target as HTMLSelectElement
  editor.chooseRegion(field.value)
  field.value = editor.regionId
}
async function showCopyIssues() {
  if (!editor.confirmPanel()) return
  tab.value = 'edit'
  mobilePanel.value = 'tools'
  await nextTick()
  workspace.value?.querySelector<HTMLButtonElement>('[aria-label="副本超限项目"] button')?.focus()
}
async function focusCopyIssue(hasLayer: boolean) {
  mobilePanel.value = hasLayer ? 'properties' : 'tools'
  await nextTick()
  const target = hasLayer
    ? propertyBody.value?.querySelector<HTMLTextAreaElement>('[data-testid="layer-text"]')
    : workspace.value?.querySelector<HTMLButtonElement>('[data-layer-id]')
  target?.focus()
  target?.scrollIntoView({ block: 'nearest' })
}
function chooseFace(event: Event): void {
  const next = editor.context?.product.faces.find(value => value.id === (event.target as HTMLSelectElement).value)
  if (next) editor.chooseRegion(next.regions[0].id)
  const field = event.target as HTMLSelectElement
  field.value = face.value?.id ?? ''
}
function beforeUnload(event: BeforeUnloadEvent): void { if (editor.changed) { event.preventDefault(); event.returnValue = '' } }
async function leave(): Promise<boolean> {
  if (!editor.changed) return true
  return await decision.value?.ask({
    title: '放弃未保存的修改？', detail: '离开当前设计后，未保存的图文和配色将丢失。', accept: '放弃修改',
  }) ?? false
}
function keyboard(event: KeyboardEvent): void {
  if (editor.readOnly || document.querySelector('dialog[open]') || tab.value !== 'edit' || editor.dragging) return
  if (event.isComposing || event.target instanceof HTMLElement && event.target.closest('input, textarea, select, [contenteditable="true"]')) return
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') { event.preventDefault(); editor.travel(event.shiftKey ? 'redo' : 'undo'); return }
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'y') { event.preventDefault(); editor.travel('redo'); return }
  if (!editor.selected) return
  if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); editor.remove(); return }
  const deltas: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }
  const delta = deltas[event.key]
  if (delta && editor.confirmPanel()) {
    event.preventDefault()
    const step = event.shiftKey ? 0.1 : 1
    editor.replace({ ...editor.selected, xMm: editor.selected.xMm + delta[0] * step, yMm: editor.selected.yMm + delta[1] * step })
  }
}
async function openSavedDesign(id: string): Promise<void> {
  const requestId = ++libraryRequest
  const active = () => requestId === libraryRequest
  editor.busy = true
  editor.error = ''
  try {
    const owner = await editor.checkIdentity()
    if (!active()) return
    if (!owner) {
      editor.error = '请返回我的设计，登录原账号后重新打开。'
      return
    }
    const action = route.query.action
    if (action !== undefined && action !== 'copy' && action !== 'rename') throw new Error('无效操作')
    await editor.reopen(id, owner, active, action === 'copy')
    if (!active()) return
    tab.value = editor.readOnly ? 'preview' : 'edit'
    if (action === 'rename' && !editor.readOnly) editName()
  } catch (cause) {
    if (active()) editor.error = cause instanceof ApiRequestError && cause.reason === 'product_image_missing'
      ? '商品底图缺失或损坏，请联系管理员恢复原图后重试' : '无法完整打开，请核对原账号和设计资源后重试。'
  } finally {
    if (active()) editor.busy = false
  }
}
function openProduct(): void {
  if (editor.handoff?.path === route.fullPath) {
    const { apply } = editor.handoff
    editor.handoff = undefined
    apply()
    return
  }
  if (fromDesigns) {
    void openSavedDesign(String(route.params.designId))
    return
  }
  const id = String(route.params.productId)
  const variant = route.query.variant
  if (variant === undefined) {
    void editor.open(id, id === 'synthetic-plane' ? undefined : null)
    return
  }
  void editor.open(id, typeof variant === 'string' ? variant : '')
}
function guardNavigation(to: { fullPath: string }) {
  return editor.handoff ? editor.handoff.path === to.fullPath : leave()
}
onBeforeRouteUpdate(guardNavigation)
onBeforeRouteLeave(guardNavigation)
onMounted(() => {
  openProduct()
  syncWide()
  window.visualViewport?.addEventListener('resize', fitViewport)
  window.addEventListener('resize', syncWide)
  window.addEventListener('beforeunload', beforeUnload)
  window.addEventListener('keydown', keyboard)
})
onBeforeUnmount(() => {
  window.visualViewport?.removeEventListener('resize', fitViewport)
  window.removeEventListener('resize', syncWide)
  window.removeEventListener('beforeunload', beforeUnload)
  window.removeEventListener('keydown', keyboard)
  editor.dispose()
})
</script>

<template>
  <div ref="workspace" :class="sideBySide && editor.contextId && editor.context && !editor.readOnly ? 'grid grid-cols-[45%_55%] grid-rows-[auto_auto_minmax(10rem,1fr)] [&>header]:col-span-2 [&>main]:col-span-2' : 'flex flex-col'" class="h-dvh overflow-y-auto bg-background max-lg:max-h-[var(--editor-height,100dvh)] max-lg:pb-[env(safe-area-inset-bottom)] max-lg:pl-[env(safe-area-inset-left)] max-lg:pr-[env(safe-area-inset-right)] lg:overflow-hidden [&>*:not(main)]:shrink-0">
    <ConfirmDialog ref="decision" />
    <a href="#editor-main" class="sr-only focus:not-sr-only focus:p-3">跳转到设计区</a>
    <header class="flex items-center justify-between gap-1 border-b border-border bg-card py-1 pl-1 pr-2 lg:gap-2 lg:min-h-16 lg:gap-3 lg:px-6 lg:py-3">
      <div class="flex min-w-0 items-center gap-1 lg:gap-4">
        <RouterLink
          :to="fromDesigns ? '/my-designs' : '/products'" class="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-1 rounded-md text-sm underline-offset-4 hover:underline"
          :aria-label="returnLabel" data-testid="leave-editor"
        >
          <ArrowLeft class="size-4" aria-hidden="true" /><span class="max-lg:sr-only">{{ returnLabel }}</span>
        </RouterLink>
        <div class="relative flex min-w-0 flex-col">
          <h1 class="truncate text-base font-semibold lg:text-lg">{{ productName }}</h1>
          <button v-if="!wide" type="button" aria-label="查看商品信息" aria-haspopup="dialog" class="absolute inset-x-0 top-1/2 min-h-11 -translate-y-1/2 rounded-md" @click="productInfo?.showModal()" />
          <dialog ref="productInfo" aria-label="商品信息" class="m-auto w-11/12 max-w-sm rounded-xl bg-card p-5 text-card-foreground backdrop:bg-black/40">
            <h2 class="wrap-anywhere font-semibold">{{ productName }}</h2>
            <p v-if="variantLabel" class="mt-2 wrap-anywhere text-sm">{{ variantLabel }}</p>
            <Button variant="outline" class="mt-4 w-full" @click="productInfo?.close()">返回编辑</Button>
          </dialog>
          <p class="flex items-center gap-1.5 text-xs text-muted-foreground" data-testid="save-state">
            <span :class="['size-2 shrink-0 rounded-full', editor.changed ? 'bg-primary' : 'bg-border']" aria-hidden="true" />
            <span v-if="variantLabel" class="truncate">{{ variantLabel }}</span>
            <span class="shrink-0">{{ statusText }}</span>
          </p>
        </div>
        <Badge v-if="!fromDesigns" variant="secondary" class="hidden sm:inline-flex" title="当前为合成模板，仅可练习编辑">合成模板</Badge>
      </div>
      <div class="flex shrink-0 items-center gap-1 lg:gap-3" aria-describedby="unavailable-help">
        <template v-if="wide && editor.context">
          <label class="flex items-center gap-2 text-sm">
            <span class="whitespace-nowrap">设计面</span>
            <span class="relative inline-flex items-center">
              <select :value="face?.id" aria-label="设计面" class="min-h-11 appearance-none rounded-md border border-input bg-card pl-3 pr-8" @change="chooseFace"><option v-for="item in editor.context.product.faces" :key="item.id" :value="item.id">{{ item.name }}</option></select>
              <ChevronDown class="pointer-events-none absolute right-2.5 size-4 text-muted-foreground" aria-hidden="true" />
            </span>
          </label>
          <label class="flex items-center gap-2 text-sm">
            <span class="whitespace-nowrap">区域</span>
            <span class="relative inline-flex items-center">
              <select :value="editor.regionId" aria-label="设计区域" class="min-h-11 appearance-none rounded-md border border-input bg-card pl-3 pr-8" @change="chooseRegion"><option v-for="item in face?.regions" :key="item.id" :value="item.id">{{ item.name }}</option></select>
              <ChevronDown class="pointer-events-none absolute right-2.5 size-4 text-muted-foreground" aria-hidden="true" />
            </span>
          </label>
        </template>
        <ActionPicker label="下载" :items="downloadActions" :compact="!wide"
          :disabled="editor.busy || !editor.context || editor.dragging || (editor.readOnly && !editor.saved)" @select="checkLogin">
          <template #trigger><Download aria-hidden="true" /><span class="max-lg:sr-only">下载</span><ChevronDown class="max-lg:hidden" aria-hidden="true" /></template>
          <template #default="{ item }"><component :is="item === '下载效果图' ? ImageDown : FileDown" aria-hidden="true" />{{ item }}</template>
        </ActionPicker>
        <BusyButton aria-haspopup="dialog" :busy="editor.saving" pending="保存中…"
          :disabled="editor.busy || !editor.context || editor.dragging || editor.readOnly || editor.listingUnknown || editor.importing"
          @click="checkLogin('保存设计', $event.currentTarget)"><Save class="max-lg:hidden" aria-hidden="true" />保存设计</BusyButton>
      </div>
    </header>
    <div v-if="editor.contextId" class="flex flex-wrap items-center gap-2 border-b bg-card px-3 text-xs lg:px-6 lg:py-1 lg:text-sm" :class="{ 'max-lg:px-1': sideBySide }">
      <Button variant="outline" class="max-lg:px-2.5" aria-haspopup="dialog" :disabled="editor.saving || editor.busy || editor.dragging || Boolean(library?.busy)" @click="customerAction('library', $event.currentTarget)"><FolderOpen class="size-4" aria-hidden="true" />我的设计</Button>
      <ProductSwitch ref="productSwitch" @login="reloginFor('switch')" @switched="tab = 'edit'; mobilePanel = null" />
      <Button v-if="editor.readOnly || editor.listingUnknown" variant="outline" :disabled="editor.checkingListing" @click="editor.checkListing().then(() => { if (!editor.readOnly) tab = 'edit' })">检查上架状态</Button>
      <Button v-if="!editor.conflict && !editor.readOnly" variant="ghost" :disabled="editor.saving" @click="editName">改名</Button>
      <dialog ref="nameDialog" aria-labelledby="name-title" class="m-auto w-11/12 max-w-sm rounded-xl border bg-card p-5 text-card-foreground backdrop:bg-black/40">
        <form class="grid gap-4" @submit.prevent="applyName">
          <label id="name-title" for="design-name" class="font-semibold">设计名称</label>
          <input id="design-name" v-model="proposedName" maxlength="180" required autofocus class="min-h-11 min-w-0 rounded-md border border-input px-3" />
          <p class="text-sm text-muted-foreground">点击“保存设计”后，新名称会和当前内容一起保存。</p>
          <p v-if="renameError" role="alert">{{ renameError }}</p>
          <Button type="submit" :disabled="!proposedName.trim()">确定</Button>
          <Button type="button" variant="ghost" @click="nameDialog?.close()">取消</Button>
        </form>
      </dialog>
      <Button v-if="editor.conflict" variant="outline" @click="conflictDialog?.showModal()">处理冲突</Button>
      <dialog data-layer="dialog" ref="conflictDialog" aria-labelledby="conflict-title" class="m-auto w-11/12 max-w-sm rounded-xl border bg-card p-5 text-card-foreground backdrop:bg-black/40" @cancel.prevent="!resolving && conflictDialog?.close()">
        <h2 id="conflict-title" class="text-lg font-semibold">保存冲突</h2>
        <p class="my-3 text-sm">其他窗口已保存更新。你可以保留当前修改，或放弃修改并重新打开最新版本。</p>
        <p role="status" class="mb-3 text-sm">{{ editor.saveMessage }}</p>
        <div class="grid gap-2">
          <Button :disabled="resolving || editor.saving" @click="editor.forkConflict()">另存副本</Button>
          <Button variant="outline" :disabled="resolving || editor.saving" @click="reloadLatest">放弃修改并加载最新版</Button>
          <Button variant="ghost" :disabled="resolving || editor.saving" @click="conflictDialog?.close()">继续编辑</Button>
        </div>
      </dialog>
      <span role="status" class="min-w-0 flex-1 wrap-anywhere" data-testid="save-message">{{ editor.saveMessage || '本机练习 · 仅使用模拟账号' }}</span>
      <Button v-if="editor.copyLimitIssues.length" variant="outline" class="min-h-11"
        @click="showCopyIssues">查看超限项目（{{ editor.copyLimitIssues.length }}）</Button>
      <EffectDialog :editor="editor" ref="effect" :key="editor.contextId" />
      <dialog
        ref="signIn"
        data-layer="dialog"
        aria-label="登录后继续"
        class="login-dialog m-auto max-h-[calc(100dvh-2.5rem)] w-[91%] max-w-[440px] overflow-y-auto overscroll-contain rounded-2xl border border-border bg-card px-5 pt-11 pb-5 text-card-foreground backdrop:bg-black/40 sm:px-10 sm:pt-12 sm:pb-6"
        @cancel.prevent="cancelSignIn"
      >
        <template v-if="signInVisible">
          <Button
            variant="ghost"
            size="icon"
            title="关闭"
            aria-label="关闭"
            class="absolute top-3 right-3 text-muted-foreground hover:text-foreground"
            @click="cancelSignIn"
          >
            <X aria-hidden="true" />
          </Button>
          <LoginForm :account="customer" modal :context-note="signInContext" @success="afterSignIn" />
          <Button v-if="customer.name.value && !customer.busy.value" class="mt-4 w-full" @click="afterSignIn">确认当前账号并继续</Button>
          <Button variant="ghost" class="mt-3 w-full" @click="cancelSignIn">返回编辑</Button>
        </template>
      </dialog>
      <DesignLibraryDialog
        ref="library"
        :editor="editor"
        :leave="leave"
        @opened="handleLibraryOpened"
        @save-current="customerAction('save')"
        @relogin="reloginFor('library')"
      />
    </div>
    <MallAccount v-else-if="editor.selection" ref="account" />
    <dialog v-else
      ref="loginDialog" aria-labelledby="login-title" aria-describedby="login-help"
      class="m-auto w-[min(24rem,calc(100%-2rem))] rounded-xl border border-border bg-card p-6 text-card-foreground shadow-lg backdrop:bg-black/40"
      @cancel.prevent="returnToEditor"
    >
      <h2 id="login-title" class="text-lg font-semibold">{{ action }}需要登录</h2>
      <p role="status" class="mt-3 text-sm font-medium">{{ notice }}</p>
      <p id="login-help" class="mt-2 text-sm leading-relaxed text-muted-foreground">图文和配色仍保留在本页，尚未上传或保存。离开页面后无法恢复。</p>
      <Button class="mt-5 min-h-11 w-full" autofocus @click="returnToEditor"><ArrowLeft aria-hidden="true" />返回编辑</Button>
    </dialog>
    <p v-if="editor.contextId" id="unavailable-help" class="sr-only">
      <template v-if="!editor.readOnly">使用模拟账号可保存设计、下载效果图和检查制版资料。</template>
      <template v-else-if="editor.saved">商品已下架，仅可查看并导出已保存版本。</template>
      <template v-else>商品已下架，尚无已保存版本可下载。</template>
    </p>
    <p v-else-if="fromDesigns" id="unavailable-help" class="sr-only">完整打开设计后才能使用保存和下载。</p>
    <p v-else-if="!editor.selection" id="unavailable-help" class="sr-only">保存和下载需要商城登录，目前尚未开放，当前仅可练习编辑。</p>
    <LoadingBlock :busy="editor.busy" :label="fromDesigns ? '正在打开设计…' : '正在打开合成模板…'" class="flex-1 p-3">
      <div class="grid gap-3 lg:grid-cols-[15rem_1fr_18rem]">
        <div class="hidden rounded-md bg-muted lg:block" />
        <div class="h-[55dvh] rounded-md bg-muted" />
        <div class="min-h-14 rounded-md bg-muted" />
      </div>
    </LoadingBlock>
    <div v-if="!editor.busy && !editor.context" class="mx-auto flex max-w-lg flex-col gap-4 p-8">
      <h2 class="text-lg font-semibold">{{ fromDesigns ? '设计未能打开' : '模板未能打开' }}</h2>
      <p v-if="editor.error" role="alert">{{ editor.error }}</p>
      <Button variant="outline" @click="openProduct"><RotateCw aria-hidden="true" />{{ fromDesigns ? '重新打开设计' : '重新打开模板' }}</Button>
    </div>
    <template v-else-if="!editor.busy && editor.context">
      <div v-if="!wide" class="flex items-center gap-1 border-b border-border bg-card px-2 py-1 text-sm [&_button]:min-w-11">
        <span class="relative flex min-w-0 flex-1 items-center">
          <select :value="face?.id" aria-label="设计面" class="min-h-11 w-full min-w-0 appearance-none rounded-md border border-input bg-card pl-2 pr-7" @change="chooseFace"><option v-for="item in editor.context.product.faces" :key="item.id" :value="item.id">{{ item.name }}</option></select>
          <ChevronDown class="pointer-events-none absolute right-1.5 size-4 text-muted-foreground" aria-hidden="true" />
        </span>
        <span class="relative flex min-w-0 flex-1 items-center">
          <select :value="editor.regionId" aria-label="设计区域" class="min-h-11 w-full min-w-0 appearance-none rounded-md border border-input bg-card pl-2 pr-7" @change="chooseRegion"><option v-for="item in face?.regions" :key="item.id" :value="item.id">{{ item.name }}</option></select>
          <ChevronDown class="pointer-events-none absolute right-1.5 size-4 text-muted-foreground" aria-hidden="true" />
        </span>
        <ViewTabs v-if="!editor.readOnly" v-model="currentTab" />
      </div>
      <main v-if="tab === 'edit' && !editor.readOnly" id="editor-main"
        class="grid flex-1 lg:min-h-0 lg:grid-cols-[var(--panel-left)_minmax(0,1fr)_var(--panel-right)] lg:grid-rows-[minmax(0,1fr)]"
        :class="sideBySide ? 'min-h-40 grid-cols-[minmax(0,1fr)_45%] grid-rows-[minmax(0,1fr)_auto]': 'min-h-min grid-cols-[minmax(0,1fr)] grid-rows-[minmax(11rem,1fr)_auto_auto]'">
        <div :class="['order-2 min-h-0 min-w-0 overflow-y-auto border-t border-border bg-card lg:order-1 lg:flex lg:flex-col lg:overflow-hidden lg:border-t-0 lg:border-r', sideBySide ? 'col-start-2 row-start-1' : 'max-lg:max-h-[36dvh]', mobilePanel !== 'tools' && 'hidden']">
          <ToolPanel :mobile="!wide" @close="mobilePanel = null" @locate="focusCopyIssue" />
        </div>
        <RegionCanvas class="order-1 min-h-0 lg:order-2" :class="{ 'row-span-2': sideBySide }" @pick="pickOnCanvas">
          <template v-if="wide" #tabs><ViewTabs v-model="currentTab" /></template>
          <template #overlay>
            <!-- 错误提示浮在画布上，不挤动顶栏与面板，避免提交瞬间按钮位移吞掉点击。 -->
            <Alert v-if="editor.error && !editor.draftError" id="editor-error" variant="destructive" data-testid="editor-error" data-editor-overlay class="absolute inset-x-3 bottom-3 z-20 shadow-lg">
              <AlertTitle>未应用这次修改</AlertTitle><AlertDescription>{{ editor.error }}</AlertDescription>
            </Alert>
          </template>
        </RegionCanvas>
        <div ref="propertyBody" :class="['order-2 min-h-0 min-w-0 overflow-y-auto scroll-pt-12 scroll-pb-2 border-t border-border bg-card lg:order-3 lg:flex lg:flex-col lg:overflow-hidden lg:border-t-0 lg:border-l', sideBySide ? 'col-start-2 row-start-1' : 'max-lg:max-h-[36dvh]', mobilePanel !== 'properties' && 'hidden']">
          <PropertyPanel v-model:advanced="advanced" :mobile="!wide" @close="mobilePanel = null" />
        </div>
        <div v-if="!wide" role="group" aria-label="设计操作" class="order-3 grid grid-cols-4 gap-1 border-t border-border bg-card p-1.5 [&_button]:min-h-12 [&_button]:flex-col [&_button]:gap-1 [&_button]:px-0 [&_button]:text-xs [&_svg]:size-5" :class="{ 'col-start-2 row-start-2': sideBySide }">
          <Button variant="ghost" data-testid="add-text" aria-label="添加文字" :disabled="editor.importing" @click="addMobileText"><Type aria-hidden="true" />文字</Button>
          <Button variant="ghost" aria-label="添加图片" aria-haspopup="dialog" :disabled="editor.importing" @click="imagePicker?.showModal()"><ImagePlus aria-hidden="true" />{{ editor.importing ? '检查中' : '图片' }}</Button>
          <Button variant="ghost" aria-label="图层" :aria-pressed="mobilePanel === 'tools'" @click="toggleLayers"><Layers aria-hidden="true" />图层 {{ editor.layers.length }}</Button>
          <Button variant="ghost" aria-label="属性面板" :aria-pressed="mobilePanel === 'properties'" :disabled="!editor.selected" @click="pickOnCanvas"><SlidersHorizontal aria-hidden="true" />属性</Button>
        </div>
        <dialog ref="imagePicker" aria-label="添加图片" class="m-auto w-11/12 max-w-sm rounded-xl bg-card p-5 text-card-foreground backdrop:bg-black/40">
          <h2 class="font-semibold">添加图片</h2>
          <p class="my-4 text-sm leading-relaxed">支持 PNG、JPG、WebP，每张不超过 10 MB，最长边 4096 像素。预览时图片只在本机处理。登录后保存设计时，会上传设计中使用的原图。</p>
          <div class="grid grid-cols-2 gap-2">
            <Button variant="ghost" @click="imagePicker?.close()">取消</Button>
            <Button variant="outline" @click="imageInput?.click()">选择图片</Button>
          </div>
        </dialog>
        <input v-if="!wide" ref="imageInput" type="file" hidden data-testid="image-file" accept="image/png,image/jpeg,image/webp" @cancel="imagePicker?.close()" @change="addMobileImage" />
      </main>
      <main v-else id="editor-main" class="flex min-h-0 flex-1 flex-col">
        <RegionCanvas readonly class="min-h-0 flex-1">
          <template v-if="wide && !editor.readOnly" #tabs><ViewTabs v-model="currentTab" /></template>
          <template #overlay>
            <Alert v-if="editor.error && !editor.draftError" id="editor-error" variant="destructive" data-testid="editor-error" data-editor-overlay class="absolute inset-x-3 bottom-3 z-20 shadow-lg">
              <AlertTitle>未应用这次修改</AlertTitle><AlertDescription>{{ editor.error }}</AlertDescription>
            </Alert>
          </template>
        </RegionCanvas>
      </main>
    </template>
  </div>
</template>
