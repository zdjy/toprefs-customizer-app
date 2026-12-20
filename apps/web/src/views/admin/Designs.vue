<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useEventListener, useMediaQuery } from '@vueuse/core'
import { useRoute, useRouter } from 'vue-router'
import {
  AlertCircle,
  AlertTriangle,
  ChevronRight,
  FolderOpen,
  RefreshCw,
  Search,
  SearchX,
  X,
} from 'lucide-vue-next'
import { adminDesign, adminDesigns, type Operator } from '@/api/admin'
import { ApiRequestError } from '@/api/client'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { BusyButton, LoadingBlock } from '@/components/ui/feedback'
import TrashPanel from '../TrashPanel.vue'
const trash = ref<InstanceType<typeof TrashPanel>>()
import DesignThumbnail from '../DesignThumbnail.vue'
import EffectDialog from '../editor/components/EffectDialog.vue'
import DesignDetail from './DesignDetail.vue'

const props = defineProps<{ user: Operator }>()
const emit = defineEmits<{ denied: [] }>()

const route = useRoute()
const router = useRouter()
const desktop = useMediaQuery('(min-width: 1024px)')
const items = ref<Awaited<ReturnType<typeof adminDesigns>>>([])
const loaded = ref(false)
const selected = ref<Awaited<ReturnType<typeof adminDesign>>>()
const downloads = ref<InstanceType<typeof EffectDialog>>()
const searchInput = ref<HTMLInputElement>()
const loading = ref(false)
const error = ref('')
const keyword = ref('')
const unlistedOnly = ref(false)
const pageSize = 20
const visibleCount = ref(pageSize)
const failedDetailId = ref('')
let requestToken = 0
let lastTriggerId = ''
let reloadOnList = false
let alive = true

function sameOperator(snapshot: Operator) {
  return alive && props.user.owner === snapshot.owner && props.user.version === snapshot.version
}

onBeforeUnmount(() => {
  alive = false
  requestToken++
})

const unlistedCount = computed(() => items.value.filter(item => !item.listed).length)
const filtered = computed(() => {
  const query = keyword.value.trim().toLowerCase()
  return items.value.filter(item => {
    if (unlistedOnly.value && item.listed) return false
    if (!query) return true
    return [item.account, item.name, item.label, item.designName].join(' ').toLowerCase().includes(query)
  })
})
const visible = computed(() => filtered.value.slice(0, visibleCount.value))
const remainingCount = computed(() => Math.max(0, filtered.value.length - visibleCount.value))
const hasFilter = computed(() => Boolean(keyword.value.trim() || unlistedOnly.value))

watch([keyword, unlistedOnly], () => {
  visibleCount.value = pageSize
})

function specLine(name: string, label: string) {
  return label ? `${name} · ${label}` : name
}

function clearFilters() {
  keyword.value = ''
  unlistedOnly.value = false
  searchInput.value?.focus()
}

async function fetchList() {
  const token = ++requestToken
  const snapshot = { ...props.user }
  failedDetailId.value = ''
  loading.value = true
  error.value = ''
  try {
    const result = await adminDesigns(snapshot)
    if (token !== requestToken || !sameOperator(snapshot)) return
    items.value = result
    loaded.value = true
  } catch (cause) {
    if (token !== requestToken || !sameOperator(snapshot)) return
    if (cause instanceof ApiRequestError && [401, 403].includes(cause.status ?? 0)) emit('denied')
    else error.value = '暂时无法读取客户设计，请刷新后重试。'
  } finally {
    if (token === requestToken && sameOperator(snapshot)) loading.value = false
  }
}

async function openDetail(id: string, syncRoute = true) {
  const token = ++requestToken
  const snapshot = { ...props.user }
  lastTriggerId = id
  failedDetailId.value = ''
  loading.value = true
  error.value = ''
  try {
    const detail = await adminDesign(snapshot, id)
    if (token !== requestToken || !sameOperator(snapshot)) return
    selected.value = detail
    if (syncRoute && route.query.design !== id) {
      void router.push({ query: { ...route.query, design: id } })
    }
  } catch (cause) {
    if (token !== requestToken || !sameOperator(snapshot)) return
    if (cause instanceof ApiRequestError && [401, 403].includes(cause.status ?? 0)) emit('denied')
    else {
      failedDetailId.value = id
      error.value = '暂时无法读取该设计详情，请刷新后重试。'
    }
  } finally {
    if (token === requestToken && sameOperator(snapshot)) loading.value = false
  }
}

function restoreTriggerFocus() {
  if (!lastTriggerId) return
  const targetId = lastTriggerId
  void nextTick(() => {
    document.querySelector<HTMLButtonElement>(`[data-design-trigger="${targetId}"]`)?.focus({ preventScroll: true })
  })
}

function closeDetail(reloadList = false) {
  requestToken++
  loading.value = false
  failedDetailId.value = ''
  selected.value = undefined
  if (route.query.design) {
    reloadOnList = reloadList
    const { design: _removed, ...rest } = route.query
    void router.replace({ query: rest })
    return
  }
  if (reloadList || !loaded.value) void fetchList()
  else restoreTriggerFocus()
}

function retryFailed() {
  const targetId = selected.value?.id || failedDetailId.value
  if (targetId) void openDetail(targetId, false)
  else void fetchList()
}

function download(kind: 'effect' | 'production') {
  const item = selected.value
  if (item) {
    void downloads.value?.open(kind, {
      owner: props.user.owner,
      designId: item.id,
      revision: item.revision,
      name: item.designName,
    })
  }
}

watch(
  () => route.query.design,
  value => {
    const id = typeof value === 'string' ? value : ''
    if (!id) {
      requestToken++
      loading.value = false
      failedDetailId.value = ''
      const shouldReload = reloadOnList || !loaded.value
      reloadOnList = false
      if (selected.value) selected.value = undefined
      if (shouldReload) void fetchList()
      else restoreTriggerFocus()
    } else if (selected.value?.id !== id) {
      void openDetail(id, false)
    }
  },
)

useEventListener(window, 'keydown', (event: KeyboardEvent) => {
  if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey || event.isComposing || event.defaultPrevented) {
    return
  }
  const target = event.target as HTMLElement | null
  if (target && (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable)) return
  if (selected.value || document.querySelector('dialog[open]') || !searchInput.value) return
  event.preventDefault()
  searchInput.value.focus()
})

onMounted(() => {
  const initialId = typeof route.query.design === 'string' ? route.query.design : ''
  if (initialId) void openDetail(initialId, false)
  else void fetchList()
})
</script>

<template>
  <section class="space-y-4">
    <TrashPanel ref="trash" :key="user.owner + ':' + user.version" :owner="user.owner" :version="user.version" @changed="fetchList" @denied="emit('denied')" />
    <Alert v-if="error" variant="destructive" class="border-primary-border bg-primary-soft">
      <AlertCircle aria-hidden="true" />
      <AlertTitle>读取失败</AlertTitle>
      <AlertDescription class="flex flex-wrap items-center justify-between gap-3">
        <span>{{ error }}</span>
        <Button type="button" variant="outline" class="min-h-11 bg-card text-foreground" :disabled="loading" @click="retryFailed">
          重试
        </Button>
      </AlertDescription>
    </Alert>

    <DesignDetail
      v-if="selected"
      :user="user"
      :design="selected"
      :loading="loading"
      @back="closeDetail(false)"
      @denied="emit('denied')"
      @download="download"
    />

    <template v-else>
      <div class="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div class="flex flex-wrap items-baseline gap-2.5">
          <h2 class="text-lg font-semibold text-foreground">客户设计</h2>
          <span aria-live="polite" class="text-sm text-muted-foreground tabular-nums">
            {{ hasFilter ? `匹配 ${filtered.length} / 共 ${items.length} 份` : `${items.length} 份` }}
          </span>
        </div>

        <div class="flex flex-wrap items-center gap-2">
          <div class="relative min-w-0 flex-1 sm:w-72 sm:flex-none">
            <Search class="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <input
              ref="searchInput"
              v-model="keyword"
              type="search"
              aria-label="查找客户设计"
              placeholder="设计名、商品规格或账号编号"
              class="h-11 w-full rounded-lg border border-input bg-card pr-10 pl-9 text-sm text-foreground placeholder:text-muted-foreground"
            />
            <button
              v-if="keyword"
              type="button"
              aria-label="清空查找条件"
              title="清空查找条件"
              class="absolute top-0 right-0 grid size-11 place-items-center rounded-r-lg text-muted-foreground hover:text-foreground"
              @click="keyword = ''; searchInput?.focus()"
            >
              <X class="size-4" aria-hidden="true" />
            </button>
          </div>

          <Button
            v-if="unlistedCount > 0"
            type="button"
            variant="outline"
            :aria-pressed="unlistedOnly"
            class="min-h-11 bg-card px-3"
            @click="unlistedOnly = !unlistedOnly"
          >
            <AlertTriangle class="size-4" aria-hidden="true" />
            <span>已下架 ({{ unlistedCount }})</span>
          </Button>

          <BusyButton variant="outline" :busy="loading" pending="刷新中…" class="min-w-22 bg-card" @click="fetchList">
            <RefreshCw class="size-4" aria-hidden="true" />
            <span>刷新</span>
          </BusyButton>
        </div>
      </div>

      <LoadingBlock :busy="loading && !loaded" label="正在读取客户设计" :rows="4">
        <div class="admin-surface divide-y divide-border rounded-xl border border-border bg-card">
          <div v-for="row in 4" :key="row" class="flex items-center gap-4 p-4">
            <span class="size-14 shrink-0 rounded-lg bg-muted" />
            <div class="flex-1 space-y-2">
              <span class="block h-4 w-48 rounded-sm bg-muted" />
              <span class="block h-3.5 w-72 max-w-full rounded-sm bg-muted" />
            </div>
            <span class="hidden h-4 w-24 rounded-sm bg-muted lg:block" />
          </div>
        </div>
      </LoadingBlock>

      <div
        v-if="loaded && !visible.length && !error"
        class="admin-surface flex flex-col items-center gap-3 rounded-xl border border-border bg-card px-6 py-14 text-center"
      >
        <div class="grid size-11 place-items-center rounded-lg bg-secondary text-muted-foreground">
          <SearchX v-if="hasFilter" class="size-5" aria-hidden="true" />
          <FolderOpen v-else class="size-5" aria-hidden="true" />
        </div>
        <p class="text-sm font-medium text-foreground">
          {{ hasFilter ? '没有匹配的客户设计' : '暂无已保存的客户设计' }}
        </p>
        <p class="text-xs text-muted-foreground">
          {{ hasFilter ? '请调整设计名、商品或账号编号，或清空当前筛选。' : '客户在编辑器中保存设计后，将在此处按最新更新时间展示。' }}
        </p>
        <Button v-if="hasFilter" type="button" variant="outline" class="mt-1 min-h-11 bg-card" @click="clearFilters">
          清空筛选
        </Button>
      </div>

      <div v-else-if="visible.length" class="admin-surface overflow-hidden rounded-xl border border-border bg-card">
        <table v-if="desktop" class="w-full border-collapse text-left text-sm">
          <thead>
            <tr class="border-b border-border bg-secondary/70 text-xs font-medium text-muted-foreground">
              <th scope="col" class="py-3 pr-3 pl-4">客户设计</th>
              <th scope="col" class="px-3 py-3">商品与规格</th>
              <th scope="col" class="w-32 px-3 py-3">客户账号</th>
              <th scope="col" class="w-48 px-3 py-3">保存版本与时间</th>
              <th scope="col" class="w-28 py-3 pr-4 pl-3 text-right">查阅</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-border">
            <tr v-for="item in visible" :key="item.id" class="transition-colors hover:bg-secondary/50">
              <td class="py-3 pr-3 pl-4">
                <div class="flex items-center gap-3">
                  <DesignThumbnail
                    :id="item.id"
                    :owner="user.owner"
                    :version="user.version"
                    :revision="item.revision"
                    :image="item.image"
                    :name="item.designName"
                    compact
                    @denied="emit('denied')"
                  />
                  <button
                    type="button"
                    :data-design-trigger="item.id"
                    class="min-h-11 min-w-0 flex-1 py-1 text-left font-medium text-foreground hover:text-primary"
                    @click="openDetail(item.id)"
                  >
                    <span class="line-clamp-2 break-words">{{ item.designName }}</span>
                  </button>
                </div>
              </td>
              <td class="px-3 py-3 text-secondary-foreground">
                <div class="space-y-1">
                  <p class="line-clamp-1 break-words">{{ specLine(item.name, item.label) }}</p>
                  <span
                    v-if="!item.listed"
                    class="inline-flex items-center gap-1 rounded-sm border border-warn-border bg-warn-soft px-1.5 py-0.5 text-xs font-medium text-warn"
                  >
                    <AlertTriangle class="size-3 shrink-0" aria-hidden="true" />
                    商品已下架
                  </span>
                </div>
              </td>
              <td class="px-3 py-3 font-medium text-foreground tabular-nums">账号 {{ item.account }}</td>
              <td class="px-3 py-3 tabular-nums">
                <p class="font-medium text-foreground">第 {{ item.revision }} 版</p>
                <p class="text-xs text-muted-foreground">{{ item.time }}</p>
              </td>
              <td class="py-3 pr-4 pl-3 text-right">
                <Button variant="ghost" class="text-destructive" @click="trash?.confirmDelete(item)">删除</Button>
                <Button type="button" variant="ghost" class="min-h-11 px-3 text-secondary-foreground" @click="openDetail(item.id)">
                  <span>查看</span>
                  <ChevronRight class="size-4" aria-hidden="true" />
                </Button>
              </td>
            </tr>
          </tbody>
        </table>

        <ul v-else class="divide-y divide-border">
          <li v-for="item in visible" :key="item.id" class="flex items-center gap-3 p-3.5 transition-colors hover:bg-secondary/50">
            <DesignThumbnail
              :id="item.id"
              :owner="user.owner"
              :version="user.version"
              :revision="item.revision"
              :image="item.image"
              :name="item.designName"
              compact
              @denied="emit('denied')"
            />
            <button
              type="button"
              :data-design-trigger="item.id"
              class="flex min-h-11 min-w-0 flex-1 items-center gap-2 text-left"
              @click="openDetail(item.id)"
            >
              <span class="min-w-0 flex-1 space-y-1">
                <span class="line-clamp-2 block break-words font-semibold text-foreground">{{ item.designName }}</span>
                <span class="line-clamp-1 block break-words text-xs text-secondary-foreground">{{ specLine(item.name, item.label) }}</span>
                <span class="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground tabular-nums">
                  <span>账号 {{ item.account }} · 第 {{ item.revision }} 版 · {{ item.time }}</span>
                  <span
                    v-if="!item.listed"
                    class="inline-flex items-center gap-1 rounded-sm border border-warn-border bg-warn-soft px-1.5 py-0.5 font-medium text-warn"
                  >
                    <AlertTriangle class="size-3 shrink-0" aria-hidden="true" />
                    商品已下架
                  </span>
                </span>
              </span>
              <ChevronRight class="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            </button>
            <Button variant="ghost" class="shrink-0 text-destructive" @click="trash?.confirmDelete(item)">删除</Button>
          </li>
        </ul>
      </div>

      <div v-if="remainingCount > 0" class="flex justify-center pt-1">
        <Button type="button" variant="outline" class="min-h-11 bg-card px-5" @click="visibleCount += pageSize">
          显示更多（剩余 {{ remainingCount }} 份）
        </Button>
      </div>
    </template>

    <EffectDialog ref="downloads" :admin="user" @denied="emit('denied')" @stale="closeDetail(true)" />
  </section>
</template>
