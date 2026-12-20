<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import {
  AlertCircle,
  AlertTriangle,
  ArrowUpRight,
  Copy,
  FolderOpen,
  Loader2,
  Pencil,
  Search,
  SearchX,
  X,
} from 'lucide-vue-next'
import { ApiRequestError } from '@/api/client'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { LoadingBlock } from '@/components/ui/feedback'
import type { useEditorStore } from '@/stores/editor'
import DesignThumbnail from '@/views/DesignThumbnail.vue'

type DesignAction = 'open' | 'copy' | 'rename'
type ScopeMode = 'all' | 'current'

const props = defineProps<{
  editor: ReturnType<typeof useEditorStore>
  leave: () => Promise<boolean>
}>()

const emit = defineEmits<{
  opened: [action: DesignAction]
  saveCurrent: []
  relogin: []
}>()

const pageSize = 15
const dialog = ref<HTMLDialogElement>()
const searchField = ref<HTMLInputElement>()
const isOpen = ref(false)
const checking = ref(false)
const loading = ref(false)
const openingId = ref('')
const openingAction = ref<DesignAction>('open')
const owner = ref('')
const entries = ref<Awaited<ReturnType<typeof props.editor.listDesigns>>>([])
const errorMessage = ref('')
const errorKind = ref<'auth' | 'load' | 'reopen' | ''>('')
const keyword = ref('')
const scope = ref<ScopeMode>('all')
const visibleCount = ref(pageSize)
let requestToken = 0
let trigger: HTMLElement | null = null
let lastAttempt: { id: string; action: DesignAction } | null = null

const currentProductId = computed(() => props.editor.context?.product.productId ?? '')
const currentProductEntries = computed(() =>
  currentProductId.value ? entries.value.filter(entry => entry.productId === currentProductId.value) : [],
)
const hasMultipleProducts = computed(() => {
  const ids = new Set(entries.value.map(entry => entry.productId))
  return ids.size > 1 && Boolean(currentProductId.value)
})
const showSearch = computed(() => entries.value.length > 3)
const filteredEntries = computed(() => {
  const query = keyword.value.trim().toLowerCase()
  return entries.value.filter(entry => {
    if (scope.value === 'current' && currentProductId.value && entry.productId !== currentProductId.value) {
      return false
    }
    if (!query) return true
    return (
      entry.designName.toLowerCase().includes(query) ||
      entry.name.toLowerCase().includes(query) ||
      entry.label.toLowerCase().includes(query)
    )
  })
})
const visibleEntries = computed(() => filteredEntries.value.slice(0, visibleCount.value))
const remainingCount = computed(() => Math.max(0, filteredEntries.value.length - visibleCount.value))
const isFiltering = computed(() => Boolean(keyword.value.trim() || scope.value === 'current'))
const pendingLoad = computed(() => checking.value || loading.value)
const busy = computed(() => checking.value || loading.value || Boolean(openingId.value))
const openingEntry = computed(() => entries.value.find(entry => entry.id === openingId.value))
const canSaveCurrent = computed(
  () => Boolean(props.editor.context && !props.editor.readOnly && !props.editor.saving && !props.editor.busy && !props.editor.importing),
)
const statusText = computed(() => {
  if (openingEntry.value) {
    const verb = openingAction.value === 'copy' ? '正在创建副本' : openingAction.value === 'rename' ? '正在加载以改名' : '正在打开'
    return `${verb}「${openingEntry.value.designName}」…`
  }
  if (pendingLoad.value) return '正在读取已保存的设计…'
  if (!entries.value.length) return ''
  if (isFiltering.value) return `找到 ${filteredEntries.value.length} / ${entries.value.length} 份作品`
  return `共 ${entries.value.length} 份已保存作品 · 按 Esc 返回`
})

watch([keyword, scope], () => {
  visibleCount.value = pageSize
})

function specLine(name: string, label: string): string {
  return label ? `${name} · ${label}` : name
}

function clearFilters(): void {
  keyword.value = ''
  scope.value = 'all'
}

function clearKeyword(): void {
  keyword.value = ''
  searchField.value?.focus()
}

function classifyError(cause: unknown, phase: 'load' | 'reopen'): { kind: 'auth' | 'load' | 'reopen'; message: string } {
  if (cause instanceof ApiRequestError) {
    if (cause.code === 'unauthorized' || cause.code === 'forbidden' || cause.status === 401 || cause.status === 403) {
      return { kind: 'auth', message: '登录状态已失效或与原账号不符，请重新登录后再查看。' }
    }
    if (cause.reason === 'product_image_missing') return { kind: phase, message: '商品底图缺失或损坏，请联系管理员恢复原图后重试' }
    if (cause.code === 'network_error') {
      return {
        kind: phase,
        message: phase === 'load' ? '网络连接异常，未能读取已保存的设计。' : '网络连接异常，未能打开所选设计，当前画布内容已保留。',
      }
    }
  }
  return {
    kind: phase,
    message: phase === 'load' ? '未能读取已保存的设计，请稍后重试。' : '无法完整打开，请核对原账号和设计资源。当前内容已保留。',
  }
}

function close(restoreFocus = false): void {
  requestToken++
  isOpen.value = false
  checking.value = false
  loading.value = false
  openingId.value = ''
  owner.value = ''
  entries.value = []
  errorMessage.value = ''
  errorKind.value = ''
  lastAttempt = null
  clearFilters()
  visibleCount.value = pageSize
  dialog.value?.close()
  if (restoreFocus) trigger?.focus({ preventScroll: true })
  trigger = null
}

function handleAuthFailure(deniedOwner?: string): void {
  if (deniedOwner && owner.value && deniedOwner !== owner.value) return
  requestToken++
  checking.value = false
  loading.value = false
  openingId.value = ''
  owner.value = ''
  entries.value = []
  lastAttempt = null
  errorKind.value = 'auth'
  errorMessage.value = '登录状态已失效或与原账号不符，请重新登录后再查看。'
}

async function fetchEntries(token: number, account: string): Promise<void> {
  loading.value = true
  errorMessage.value = ''
  errorKind.value = ''
  try {
    const result = await props.editor.listDesigns(account)
    if (token !== requestToken) return
    entries.value = result
  } catch (cause) {
    if (token !== requestToken) return
    const classified = classifyError(cause, 'load')
    if (classified.kind === 'auth') {
      handleAuthFailure(account)
      return
    }
    errorKind.value = classified.kind
    errorMessage.value = classified.message
  } finally {
    if (token === requestToken) loading.value = false
  }
}
async function open(source?: HTMLElement | null): Promise<boolean> {
  if (props.editor.saving || checking.value || busy.value) return false
  trigger = source ?? null
  const token = ++requestToken
  checking.value = true
  errorMessage.value = ''
  errorKind.value = ''
  entries.value = []
  try {
    const current = await props.editor.checkIdentity()
    if (token !== requestToken) return false
    if (!current) {
      checking.value = false
      return true
    }
    owner.value = current
    isOpen.value = true
    checking.value = false
    await nextTick()
    if (token !== requestToken || !dialog.value?.isConnected) return false
    if (!dialog.value.open) dialog.value.showModal()
    await fetchEntries(token, current)
    return false
  } catch (cause) {
    if (token !== requestToken) return false
    checking.value = false
    isOpen.value = true
    await nextTick()
    if (token !== requestToken || !dialog.value?.isConnected) return false
    if (!dialog.value.open) dialog.value.showModal()
    const classified = classifyError(cause, 'load')
    if (classified.kind === 'auth') {
      handleAuthFailure()
    } else {
      errorKind.value = classified.kind
      errorMessage.value = classified.message
    }
    return false
  }
}

async function reopen(id: string, action: DesignAction = 'open'): Promise<void> {
  if (busy.value || props.editor.saving || errorKind.value === 'auth' || !dialog.value?.open) return
  if (!await props.leave() || !dialog.value?.open) return
  const token = requestToken
  const currentOwner = owner.value
  openingId.value = id
  openingAction.value = action
  lastAttempt = { id, action }
  errorMessage.value = ''
  errorKind.value = ''
  try {
    await props.editor.reopen(id, currentOwner, () => token === requestToken, action === 'copy')
    if (token !== requestToken) return
    close(false)
    emit('opened', action)
  } catch (cause) {
    if (token !== requestToken) return
    const classified = classifyError(cause, 'reopen')
    if (classified.kind === 'auth') {
      handleAuthFailure(currentOwner)
      return
    }
    errorKind.value = classified.kind
    errorMessage.value = classified.message
  } finally {
    if (token === requestToken) openingId.value = ''
  }
}

async function retry(): Promise<void> {
  if (busy.value) return
  if (errorKind.value === 'auth') {
    close(false)
    emit('relogin')
    return
  }
  if (errorKind.value === 'reopen' && lastAttempt) {
    await reopen(lastAttempt.id, lastAttempt.action)
    return
  }
  if (owner.value) {
    await fetchEntries(++requestToken, owner.value)
  } else if (await open(trigger)) {
    close(false)
    emit('relogin')
  }
}

function onThumbnailDenied(deniedOwner: string): void {
  if (!isOpen.value || errorKind.value === 'auth') return
  handleAuthFailure(deniedOwner)
}

function requestSaveCurrent(): void {
  close(false)
  emit('saveCurrent')
}

onBeforeUnmount(() => {
  requestToken++
})

defineExpose({ open, close, busy })
</script>

<template>
  <dialog
    ref="dialog"
    data-layer="dialog"
    data-testid="design-library-dialog"
    aria-labelledby="design-library-title"
    class="studio-popover fixed inset-x-0 top-auto bottom-0 m-0 max-h-[88dvh] w-full max-w-none overflow-hidden rounded-t-2xl border border-border bg-card p-0 text-card-foreground backdrop:bg-black/45 sm:inset-0 sm:m-auto sm:max-h-[84dvh] sm:w-[min(44rem,calc(100%-2rem))] sm:rounded-2xl"
    @click.self="close(true)"
    @cancel.prevent="close(true)"
  >
    <div v-if="isOpen" class="flex max-h-[88dvh] flex-col sm:max-h-[84dvh]">
      <header class="shrink-0 border-b border-border bg-card px-4 pt-2.5 pb-3 sm:px-5 sm:pt-4 sm:pb-3.5">
        <div class="mx-auto mb-2.5 h-1 w-9 rounded-full bg-border-strong sm:hidden" aria-hidden="true" />
        <div class="flex items-center justify-between gap-3">
          <div class="flex min-w-0 items-baseline gap-2">
            <h2 id="design-library-title" class="text-base font-semibold tracking-tight text-foreground sm:text-lg">
              我的设计
            </h2>
            <span v-if="!pendingLoad && entries.length" class="text-xs tabular-nums text-muted-foreground">
              {{ entries.length }} 份
            </span>
          </div>
          <Button type="button" variant="ghost" class="shrink-0 sm:min-h-9" @click="close(true)">
            <X class="size-4" aria-hidden="true" />
            返回编辑
          </Button>
        </div>

        <div
          v-if="editor.changed && !editor.readOnly"
          class="mt-2.5 flex items-center gap-2 rounded-lg border border-warn-border bg-warn-soft px-3 py-2 text-xs text-warn"
        >
          <AlertTriangle class="size-3.5 shrink-0" aria-hidden="true" />
          <span class="min-w-0 flex-1 leading-snug">当前画布有未保存更改，切换其他作品前会再次确认。</span>
        </div>

        <div v-if="showSearch || hasMultipleProducts" class="mt-2.5 flex flex-wrap items-center gap-2">
          <div v-if="showSearch" class="relative flex min-w-0 flex-[1_1_13rem] items-center">
            <Search aria-hidden="true" class="pointer-events-none absolute left-3 size-4 text-muted-foreground" />
            <input
              ref="searchField"
              v-model="keyword"
              type="search"
              aria-label="搜索设计名称"
              placeholder="搜索作品名称或商品…"
              class="min-h-11 w-full min-w-0 rounded-lg border border-input bg-card pr-11 pl-9 text-base text-foreground transition-colors placeholder:text-muted-foreground hover:border-foreground sm:min-h-9 sm:pr-9 sm:text-sm"
            />
            <button
              v-if="keyword"
              type="button"
              aria-label="清除搜索关键词"
              title="清除搜索"
              class="absolute top-0 right-0 grid size-11 place-items-center rounded-r-lg text-muted-foreground hover:text-foreground sm:size-9"
              @click="clearKeyword"
            >
              <X class="size-4" aria-hidden="true" />
            </button>
          </div>

          <div
            v-if="hasMultipleProducts"
            role="group"
            aria-label="筛选范围"
            class="inline-flex min-h-11 shrink-0 items-center gap-0.5 rounded-lg border border-input bg-card p-0.5 lg:min-h-9"
          >
            <button
              type="button"
              :aria-pressed="scope === 'all'"
              :class="[
                'inline-flex min-h-11 items-center rounded-[5px] px-2.5 text-xs font-medium tabular-nums transition-colors lg:min-h-8',
                scope === 'all'
                  ? 'bg-foreground font-semibold text-background'
                  : 'text-secondary-foreground hover:bg-secondary hover:text-foreground',
              ]"
              @click="scope = 'all'"
            >
              全部 {{ entries.length }}
            </button>
            <button
              type="button"
              :aria-pressed="scope === 'current'"
              :class="[
                'inline-flex min-h-11 items-center rounded-[5px] px-2.5 text-xs font-medium tabular-nums transition-colors lg:min-h-8',
                scope === 'current'
                  ? 'bg-foreground font-semibold text-background'
                  : 'text-secondary-foreground hover:bg-secondary hover:text-foreground',
              ]"
              @click="scope = 'current'"
            >
              当前商品 {{ currentProductEntries.length }}
            </button>
          </div>
        </div>
      </header>

      <div v-if="errorMessage" class="shrink-0 border-b border-border bg-card px-4 py-3 sm:px-5">
        <Alert
          variant="destructive"
          class="flex flex-wrap items-center justify-between gap-3 rounded-xl border-primary-border bg-primary-soft px-3.5 py-3"
        >
          <div class="flex min-w-0 flex-1 items-start gap-2.5">
            <AlertCircle class="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
            <div class="min-w-0">
              <AlertTitle class="text-sm font-semibold text-primary">
                {{ errorKind === 'auth' ? '需要重新验证账号' : '操作未能完成' }}
              </AlertTitle>
              <AlertDescription class="mt-0.5 text-xs leading-relaxed text-secondary-foreground">
                {{ errorMessage }}
              </AlertDescription>
            </div>
          </div>
          <Button type="button" variant="outline" class="shrink-0 sm:min-h-9" :disabled="busy" @click="retry">
            {{ errorKind === 'auth' ? '重新登录' : '重试' }}
          </Button>
        </Alert>
      </div>

      <div class="min-h-0 flex-1 overflow-y-auto overscroll-contain bg-secondary/35 px-4 py-3 sm:px-5 sm:py-3.5">
        <LoadingBlock :busy="pendingLoad && !entries.length" label="正在读取设计…">
          <div class="space-y-2.5">
            <div
              v-for="placeholder in 4"
              :key="placeholder"
              data-slot="skeleton"
              class="grid grid-cols-[60px_minmax(0,1fr)] items-center gap-x-3 gap-y-2 rounded-xl border border-border bg-card p-3 motion-safe:animate-pulse sm:grid-cols-[60px_minmax(0,1fr)_auto]"
            >
              <div class="studio-plinth-mini size-15 rounded-lg border border-border" />
              <div class="space-y-2">
                <div class="h-4 w-2/3 rounded-sm bg-muted" />
                <div class="h-3 w-1/2 rounded-sm bg-muted" />
                <div class="h-3 w-2/5 rounded-sm bg-muted" />
              </div>
              <div class="col-span-2 flex justify-end gap-1.5 sm:col-span-1">
                <div class="h-9 w-16 rounded-md bg-muted" />
              </div>
            </div>
          </div>
        </LoadingBlock>

        <div
          v-if="!pendingLoad && !entries.length && !errorMessage"
          class="mx-auto my-4 flex max-w-sm flex-col items-center gap-3 rounded-xl border border-border bg-card px-5 py-8 text-center"
        >
          <div class="studio-plinth-mini grid size-16 place-items-center rounded-2xl border border-border text-secondary-foreground">
            <FolderOpen class="size-7" aria-hidden="true" />
          </div>
          <h3 class="text-base font-semibold text-foreground">还没有保存的设计</h3>
          <p class="text-xs leading-relaxed text-muted-foreground">
            点击顶栏「保存设计」即可把当前作品保存到这里，随时在编辑器内快速切换或复制。
          </p>
          <Button v-if="canSaveCurrent" type="button" class="mt-1 sm:min-h-9" @click="requestSaveCurrent">
            保存当前设计
          </Button>
        </div>

        <div
          v-else-if="!pendingLoad && entries.length && !filteredEntries.length"
          class="mx-auto my-4 flex max-w-sm flex-col items-center gap-2.5 rounded-xl border border-border bg-card px-5 py-8 text-center"
        >
          <div class="studio-plinth-mini grid size-14 place-items-center rounded-xl border border-border text-muted-foreground">
            <SearchX class="size-6" aria-hidden="true" />
          </div>
          <h3 class="text-sm font-semibold text-foreground">没有匹配的设计</h3>
          <p class="text-xs text-muted-foreground">可调整关键词或切回全部商品查看。</p>
          <Button type="button" variant="outline" class="mt-1 sm:min-h-9" @click="clearFilters">清除筛选</Button>
        </div>

        <ul v-else-if="visibleEntries.length" :aria-busy="busy" class="space-y-2">
          <li
            v-for="entry in visibleEntries"
            :key="entry.id"
            :aria-current="entry.id === editor.designId ? 'true' : undefined"
            :class="[
              'studio-card grid grid-cols-[60px_minmax(0,1fr)] items-center gap-x-3 gap-y-2.5 rounded-xl border p-2.5 transition-colors sm:grid-cols-[60px_minmax(0,1fr)_auto] sm:gap-x-3.5 sm:px-3.5 sm:py-3',
              entry.id === editor.designId
                ? 'border-border-strong bg-secondary/80'
                : 'border-border bg-card hover:border-border-strong',
            ]"
          >
            <DesignThumbnail
              compact
              :owner="owner"
              :id="entry.id"
              :revision="entry.revision"
              :image="entry.image"
              :name="entry.designName"
              @denied="onThumbnailDenied"
            />

            <div class="min-w-0 wrap-anywhere">
              <div class="flex flex-wrap items-center gap-1.5">
                <h3
                  :id="'library-entry-' + entry.id"
                  class="min-w-0 truncate text-sm font-semibold text-foreground"
                >{{ entry.designName }}</h3>
                <span
                  v-if="entry.id === editor.designId"
                  class="inline-flex shrink-0 items-center rounded-[5px] border border-border-strong bg-card px-1.5 py-0.5 text-[11px] font-semibold leading-tight text-foreground"
                >
                  当前编辑
                </span>
                <span
                  v-if="!entry.listed"
                  class="inline-flex shrink-0 items-center gap-1 rounded-[5px] border border-warn-border bg-warn-soft px-1.5 py-0.5 text-[11px] font-semibold leading-tight text-warn"
                >
                  <AlertTriangle class="size-3 shrink-0" aria-hidden="true" />
                  商品已下架
                </span>
              </div>
              <p class="mt-0.5 truncate text-xs text-secondary-foreground">
                {{ specLine(entry.name, entry.label) }}
              </p>
              <p class="mt-0.5 truncate text-[11.5px] tabular-nums text-muted-foreground">
                修订 {{ entry.revision }} · 更新于 {{ entry.time }}
              </p>
            </div>

            <div
              class="col-span-2 flex items-center justify-end gap-1.5 border-t border-border/60 pt-2 sm:col-span-1 sm:border-t-0 sm:pt-0"
            >
              <Button
                v-if="entry.listed"
                type="button"
                variant="ghost"
                class="px-2.5 text-xs text-secondary-foreground hover:text-foreground sm:min-h-9"
                :aria-describedby="'library-entry-' + entry.id"
                :disabled="busy"
                title="打开此作品并修改名称"
                @click="reopen(entry.id, 'rename')"
              >
                <Pencil class="size-3.5" aria-hidden="true" />
                改名
              </Button>
              <Button
                v-if="entry.listed"
                type="button"
                variant="ghost"
                class="px-2.5 text-xs text-secondary-foreground hover:text-foreground sm:min-h-9"
                :aria-describedby="'library-entry-' + entry.id"
                :disabled="busy"
                title="基于此作品创建未保存副本"
                @click="reopen(entry.id, 'copy')"
              >
                <Copy class="size-3.5" aria-hidden="true" />
                复制
              </Button>
              <Button
                type="button"
                variant="outline"
                class="min-w-18 px-3.5 text-[13px] font-medium hover:border-foreground hover:bg-foreground hover:text-background sm:min-h-9"
                :aria-describedby="'library-entry-' + entry.id"
                :disabled="busy"
                @click="reopen(entry.id, 'open')"
              >
                <Loader2 v-if="openingId === entry.id" class="size-3.5 motion-safe:animate-spin" aria-hidden="true" />
                {{ openingId === entry.id ? '打开中…' : entry.listed ? '打开' : '查看' }}
              </Button>
            </div>
          </li>
        </ul>

        <div v-if="remainingCount > 0" class="mt-3.5 flex justify-center">
          <Button type="button" variant="outline" class="px-5 sm:min-h-9" @click="visibleCount += pageSize">
            加载更多（还有 {{ remainingCount }} 份）
          </Button>
        </div>
      </div>

      <footer class="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-border bg-card px-4 py-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))] sm:px-5">
        <p role="status" class="min-w-0 truncate text-xs tabular-nums text-muted-foreground">
          {{ statusText }}
        </p>
        <RouterLink
          to="/my-designs"
          class="inline-flex min-h-11 shrink-0 items-center gap-1 rounded-md px-2 text-xs font-medium text-secondary-foreground underline-offset-4 hover:text-foreground hover:underline sm:min-h-9"
          @click="close(false)"
        >
          管理全部设计
          <ArrowUpRight class="size-3.5" aria-hidden="true" />
        </RouterLink>
      </footer>
    </div>
  </dialog>
</template>
