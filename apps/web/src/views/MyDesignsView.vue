<script setup lang="ts">
import { computed, onMounted, ref, shallowRef, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { useEventListener, useMediaQuery } from '@vueuse/core'
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  ChevronDown,
  FolderOpen,
  LayoutGrid,
  List,
  RotateCw,
  Search,
  SearchX,
  Trash2,
  X,
} from 'lucide-vue-next'
import { ApiRequestError } from '@/api/client'
import { designUsage, listDesigns } from '@/api/designs/library'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { LoadingBlock } from '@/components/ui/feedback'
import { useSessionStore } from '@/stores/session'
import EffectDialog from './editor/components/EffectDialog.vue'
import TrashPanel from './TrashPanel.vue'
import DesignThumbnail from './DesignThumbnail.vue'
import DesignCardActions, { type DesignCardItem } from './my-designs/DesignCardActions.vue'
import StudioBandArt from './my-designs/StudioBandArt.vue'

type SortOrder = 'newest' | 'oldest' | 'name' | 'product'
type ViewMode = 'grid' | 'list'

const session = useSessionStore()
const route = useRoute()
const router = useRouter()
const trash = ref<InstanceType<typeof TrashPanel>>()
const downloads = ref<InstanceType<typeof EffectDialog>>()
const searchField = ref<HTMLInputElement>()
const compact = useMediaQuery('(max-width: 639px)')
const account = computed(() => (session.state?.status === 'authenticated' ? session.state.id : ''))
const designs = shallowRef<Awaited<ReturnType<typeof listDesigns>>>()
const failure = ref('')
const pageSize = 12
const header = ref<HTMLElement>()
const library = ref<HTMLElement>()
let deniedOwner: string | undefined
const visibleCount = ref(pageSize)
const usage = shallowRef<Awaited<ReturnType<typeof designUsage>> | null>()
const previewUrls = ref<Record<string, string>>({})
const thumbStatuses = ref<Record<string, { canRetry: boolean; caption: string; rendering: boolean }>>({})
const thumbRefs = new Map<string, InstanceType<typeof DesignThumbnail>>()

const queryString = (value: unknown) => (typeof value === 'string' ? value : '')
const parseSort = (value: unknown): SortOrder =>
  value === 'oldest' || value === 'name' || value === 'product' ? value : 'newest'
const parseView = (value: unknown): ViewMode => (value === 'list' ? 'list' : 'grid')

const keyword = ref(queryString(route.query.q))
const productId = ref(queryString(route.query.product))
const sortOrder = ref<SortOrder>(parseSort(route.query.sort))
const viewMode = ref<ViewMode>(parseView(route.query.view))
const searchFocused = ref(false)

const productOptions = computed(() => {
  const unique = new Map<string, { name: string; count: number }>()
  const nameCounts = new Map<string, number>()
  for (const item of designs.value ?? []) {
    const existing = unique.get(item.productId)
    if (existing) {
      existing.count += 1
    } else {
      unique.set(item.productId, { name: item.name, count: 1 })
      nameCounts.set(item.name, (nameCounts.get(item.name) ?? 0) + 1)
    }
  }
  return [...unique.entries()].map(([id, { name, count }]) => {
    const baseLabel = (nameCounts.get(name) ?? 0) > 1 ? `${name} · ${id}` : name
    return {
      id,
      baseLabel,
      label: `${baseLabel}（${count}）`,
    }
  })
})

const filtered = computed(() => {
  const query = keyword.value.trim().toLowerCase()
  const matches = (designs.value ?? []).filter(item => {
    if (productId.value && item.productId !== productId.value) return false
    if (!query) return true
    return (
      item.designName.toLowerCase().includes(query) ||
      item.name.toLowerCase().includes(query) ||
      item.label.toLowerCase().includes(query)
    )
  })
  return matches.sort((a, b) => {
    if (sortOrder.value === 'oldest') return a.updatedAt - b.updatedAt
    if (sortOrder.value === 'name') return a.designName.localeCompare(b.designName, 'zh-CN')
    if (sortOrder.value === 'product') return a.name.localeCompare(b.name, 'zh-CN') || (b.updatedAt - a.updatedAt)
    return b.updatedAt - a.updatedAt
  })
})

const visibleDesigns = computed(() => filtered.value.slice(0, visibleCount.value))
const remainingCount = computed(() => Math.max(0, filtered.value.length - visibleCount.value))
const isFiltering = computed(() => Boolean(productId.value || keyword.value.trim()))
const selectedProductLabel = computed(
  () => productOptions.value.find(option => option.id === productId.value)?.baseLabel ?? '',
)

const quotaTier = computed<'normal' | 'warn' | 'full'>(() => {
  const current = usage.value
  if (!current || current.limit <= 0) return 'normal'
  if (current.used >= current.limit) return 'full'
  if (current.used / current.limit >= 0.8) return 'warn'
  return 'normal'
})

watch(
  () => route.query,
  query => {
    const q = queryString(query.q)
    const product = queryString(query.product)
    const sort = parseSort(query.sort)
    const view = parseView(query.view)
    if (keyword.value !== q) keyword.value = q
    if (productId.value !== product) productId.value = product
    if (sortOrder.value !== sort) sortOrder.value = sort
    if (viewMode.value !== view) viewMode.value = view
  },
)

watch([keyword, productId, sortOrder, viewMode], ([q, product, sort, view]) => {
  visibleCount.value = pageSize
  const nextQuery: Record<string, string> = {}
  if (q.trim()) nextQuery.q = q
  if (product) nextQuery.product = product
  if (sort !== 'newest') nextQuery.sort = sort
  if (view !== 'grid') nextQuery.view = view
  const current = {
    q: queryString(route.query.q),
    product: queryString(route.query.product),
    sort: parseSort(route.query.sort),
    view: parseView(route.query.view),
  }
  if (
    current.q !== (nextQuery.q ?? '') ||
    current.product !== (nextQuery.product ?? '') ||
    current.sort !== sort ||
    current.view !== view
  ) {
    void router.replace({ query: nextQuery })
  }
})

function setPreview(designId: string, url: string): void {
  if (url) {
    previewUrls.value = { ...previewUrls.value, [designId]: url }
  } else if (designId in previewUrls.value) {
    const { [designId]: _removed, ...rest } = previewUrls.value
    previewUrls.value = rest
  }
}

function setThumbStatus(
  designId: string,
  state: { canRetry: boolean; caption: string; rendering: boolean },
): void {
  thumbStatuses.value = { ...thumbStatuses.value, [designId]: state }
}

function bindThumbRef(designId: string, instance: unknown): void {
  if (instance && typeof instance === 'object' && 'retry' in instance) {
    thumbRefs.set(designId, instance as InstanceType<typeof DesignThumbnail>)
  } else {
    thumbRefs.delete(designId)
  }
}

function retryListThumb(designId: string): void {
  thumbRefs.get(designId)?.retry()
}

function clearFilters(): void {
  keyword.value = ''
  productId.value = ''
}

function clearKeyword(): void {
  keyword.value = ''
  searchField.value?.focus()
}

const thumbnailOwner = computed(() => (session.busy ? '' : account.value))

function openDownload(kind: 'effect' | 'production', design: DesignCardItem): void {
  if (!account.value || session.busy) return
  void downloads.value?.open(kind, {
    owner: account.value,
    designId: design.id,
    revision: design.revision,
    name: design.designName,
    spec: specLine(design.designName, design.name, design.label),
    previewUrl: previewUrls.value[design.id] || design.image,
  })
}

function accessDenied(owner: string): void {
  if (session.state?.status !== 'authenticated' || session.state.id !== owner) return
  deniedOwner = owner
  designs.value = undefined
  void session.refresh()
}

function refresh(): void {
  deniedOwner = undefined
  void session.refresh()
}

function specLine(designName: string, name: string, label: string): string {
  if (!label) return name
  return designName.trim() === name.trim() ? label : `${name} · ${label}`
}

onMounted(refresh)
useEventListener(window, 'focus', refresh)
useEventListener(window, 'keydown', (event: KeyboardEvent) => {
  if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey || event.isComposing || event.defaultPrevented) {
    return
  }
  const target = event.target as HTMLElement | null
  if (target && (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable)) return
  if (document.querySelector('dialog[open]')) return
  if (!designs.value?.length || !searchField.value || searchField.value.disabled) return
  event.preventDefault()
  searchField.value.focus()
})

watch(
  [() => session.state, () => session.busy],
  async ([state, busy], [previous], cleanup) => {
    // 窗口重新聚焦可能发生在按下和松开之间，同账号复核时保留正在操作的链接。
    if (state?.status !== 'authenticated' || previous?.status !== 'authenticated' || state.id !== previous.id) {
      designs.value = undefined
      usage.value = undefined
      previewUrls.value = {}
      thumbStatuses.value = {}
      if (previous?.status === 'authenticated' && (state?.status !== 'authenticated' || state.id !== previous.id)) {
        clearFilters()
        sortOrder.value = 'newest'
        viewMode.value = 'grid'
      }
      visibleCount.value = pageSize
    } else if (
      busy &&
      ![header.value, library.value].some(area => area?.querySelector(':is(a, button):is(:hover, :active, :focus)'))
    ) {
      designs.value = undefined
    }
    failure.value = ''
    if (busy) return
    if (session.canLogin) {
      await router.replace({ name: 'login', query: { returnTo: '/my-designs' } })
      return
    }
    if (state?.status !== 'authenticated') {
      failure.value = session.message || '暂时无法确认登录状态，请重试。'
      return
    }

    if (state.id === deniedOwner) {
      failure.value = '无法确认设计访问权限，请重试。'
      return
    }
    let current = true
    cleanup(() => {
      current = false
    })
    void designUsage(state.id)
      .then(result => {
        if (current) usage.value = result
      })
      .catch(error => {
        if (!current) return
        if (error instanceof ApiRequestError && (error.status === 401 || error.status === 403)) {
          accessDenied(state.id)
        } else {
          usage.value = null
        }
      })
    try {
      const items = await listDesigns(state.id)
      if (current) designs.value = items
    } catch (error) {
      if (!current) return
      designs.value = undefined
      if (error instanceof ApiRequestError && (error.code === 'unauthorized' || error.code === 'forbidden')) {
        deniedOwner = state.id
        await session.refresh()
        return
      }
      failure.value = '无法加载设计列表，请重试。'
    }
  },
  { flush: 'sync' },
)
</script>

<template>
  <section class="studio-band" aria-label="我的设计页头与筛选">
    <StudioBandArt />
    <div class="relative z-10 mx-auto w-full max-w-7xl px-4 pt-3.5 pb-3 sm:pt-7 sm:pb-5 xl:px-6">
      <div ref="header" class="mb-2.5 flex flex-col gap-2 sm:mb-5 sm:flex-row sm:flex-wrap sm:items-end sm:justify-between sm:gap-5">
        <div class="min-w-0">
          <div class="flex items-center justify-between gap-2.5">
            <h1 class="text-[22px] font-semibold tracking-tight text-foreground sm:text-[28px] sm:leading-tight">
              我的设计
            </h1>
            <TrashPanel v-if="account && usage?.trashEnabled" :key="account" ref="trash" :owner="account" @changed="refresh" @denied="accessDenied(account)" />
            <Button v-if="compact && designs?.length" as-child variant="outline" class="min-h-11 shrink-0 px-3.5 text-[13px] font-medium">
              <RouterLink to="/products">去选商品 <ArrowRight aria-hidden="true" /></RouterLink>
            </Button>
          </div>
          <p class="mt-1 hidden text-sm leading-relaxed text-muted-foreground sm:block">
            查看并管理你已保存的定制裁判装备，随时续编或下载效果图与制版资料。
          </p>
        </div>

        <div class="flex w-full flex-wrap items-center gap-3 sm:w-auto">
          <div
            v-if="designs && thumbnailOwner"
            :class="[
              'flex min-h-9 w-full items-center justify-between gap-3 rounded-lg border px-3 sm:min-h-11 sm:w-auto sm:justify-start sm:rounded-[10px] sm:px-3.5',
              quotaTier === 'full'
                ? 'border-primary-border bg-primary-soft text-primary'
                : quotaTier === 'warn'
                  ? 'border-warn-border bg-warn-soft text-warn'
                  : 'border-border bg-card text-secondary-foreground',
            ]"
          >
            <template v-if="usage">
              <span data-testid="design-usage" class="text-[13px] whitespace-nowrap tabular-nums">
                已用 {{ usage.used }} / {{ usage.limit }} 份
              </span>
              <progress
                :value="usage.used"
                :max="usage.limit"
                aria-label="设计份数使用情况"
                :aria-valuetext="`已用 ${usage.used} / ${usage.limit} 份`"
                :class="[
                  'studio-progress h-[7px] w-28 rounded-full sm:w-21',
                  quotaTier === 'full' && 'is-full',
                  quotaTier === 'warn' && 'is-warn',
                ]"
              />
            </template>
            <Button v-else-if="usage === null" variant="ghost" class="min-h-11 px-2 text-[13px]" @click="refresh">
              重新获取份数
            </Button>
            <span v-else class="text-[13px] text-muted-foreground">正在读取份数…</span>
          </div>

          <Button v-if="!compact && designs?.length" as-child variant="outline" class="min-h-11 shrink-0 px-4.5 font-medium">
            <RouterLink to="/products">去选商品 <ArrowRight aria-hidden="true" /></RouterLink>
          </Button>
        </div>
      </div>

      <div
        v-if="designs && thumbnailOwner && usage && usage.limit > 0 && usage.used >= usage.limit"
        role="status"
        class="mb-3.5 flex flex-wrap items-start gap-2.5 rounded-[10px] border border-primary-border bg-primary-soft px-4 py-3 text-sm text-primary"
      >
        <AlertCircle class="mt-0.5 size-4.5 shrink-0" aria-hidden="true" />
        <div class="min-w-0 flex-1">
          <p class="font-semibold">保存份数已达上限（{{ usage.used }} / {{ usage.limit }} 份）</p>
          <p class="mt-0.5 text-[13px] text-secondary-foreground">
            仍可更新或导出已有作品；如需新增作品，请联系管理员提高上限。
          </p>
        </div>
      </div>

      <Alert
        v-if="failure"
        variant="destructive"
        class="mb-2 flex flex-wrap items-center justify-between gap-3 rounded-[10px] border-primary-border bg-primary-soft px-4 py-3.5"
      >
        <div class="flex min-w-0 flex-1 items-start gap-2.5">
          <AlertCircle class="mt-0.5 size-4.5 shrink-0 text-primary" aria-hidden="true" />
          <div class="min-w-0">
            <AlertTitle class="font-semibold text-primary">{{ failure }}</AlertTitle>
            <AlertDescription class="mt-0.5 text-[13px] text-secondary-foreground">
              你的已保存作品未受影响，请检查网络后重新尝试。
            </AlertDescription>
          </div>
        </div>
        <Button variant="outline" class="min-h-11 shrink-0" @click="refresh">重试</Button>
      </Alert>

      <div v-else-if="designs?.length !== 0" class="flex flex-wrap items-center gap-2 sm:gap-2.5">
        <div
          class="relative flex min-h-11 min-w-0 flex-[1_1_240px] items-center rounded-lg border border-input bg-card transition-colors hover:border-foreground has-[input:focus-visible]:outline-2 has-[input:focus-visible]:outline-offset-2 has-[input:focus-visible]:outline-ring"
        >
          <Search aria-hidden="true" class="pointer-events-none absolute left-3 size-4 text-muted-foreground" />
          <input
            ref="searchField"
            v-model="keyword"
            :disabled="!designs"
            aria-label="搜索设计名称"
            placeholder="按名称、商品或规格筛选我的作品…"
            type="search"
            class="studio-search h-11 w-full min-w-0 bg-transparent pr-11 pl-9.5 text-base text-foreground outline-none placeholder:text-muted-foreground sm:text-sm"
            @focus="searchFocused = true"
            @blur="searchFocused = false"
          />
          <span
            v-if="!compact && !keyword && !searchFocused && designs"
            aria-hidden="true"
            class="pointer-events-none absolute right-2.5 hidden h-5.5 min-w-5.5 place-items-center rounded-[5px] border border-border-strong bg-secondary px-1.5 text-[11px] font-semibold text-muted-foreground sm:inline-grid"
          >/</span>
          <button
            v-if="keyword"
            type="button"
            aria-label="清除搜索关键词"
            title="清除搜索"
            class="absolute top-0 right-0 grid size-11 place-items-center rounded-r-lg text-muted-foreground hover:text-foreground"
            @click="clearKeyword"
          >
            <X class="size-4" aria-hidden="true" />
          </button>
        </div>

        <div class="relative min-w-0 flex-[1_1_calc(50%-0.25rem)] sm:flex-[0_1_12rem]">
          <select
            v-model="productId"
            :disabled="!designs"
            aria-label="按商品筛选"
            class="min-h-11 w-full min-w-0 cursor-pointer appearance-none rounded-lg border border-input bg-card pr-8 pl-3 text-[13px] text-foreground transition-colors hover:border-foreground disabled:cursor-not-allowed disabled:opacity-50 sm:text-sm"
          >
            <option value="">全部商品</option>
            <option v-for="option in productOptions" :key="option.id" :value="option.id">{{ option.label }}</option>
          </select>
          <ChevronDown
            aria-hidden="true"
            class="pointer-events-none absolute top-1/2 right-2.5 size-4 -translate-y-1/2 text-muted-foreground"
          />
        </div>

        <div class="relative min-w-0 flex-[1_1_calc(50%-0.25rem)] sm:flex-[0_1_9.75rem]">
          <select
            v-model="sortOrder"
            :disabled="!designs"
            aria-label="排序方式"
            class="min-h-11 w-full min-w-0 cursor-pointer appearance-none rounded-lg border border-input bg-card pr-8 pl-3 text-[13px] text-foreground transition-colors hover:border-foreground disabled:cursor-not-allowed disabled:opacity-50 sm:text-sm"
          >
            <option value="newest">最近更新</option>
            <option value="oldest">最早更新</option>
            <option value="name">名称 A–Z</option>
            <option value="product">按商品归类</option>
          </select>
          <ChevronDown
            aria-hidden="true"
            class="pointer-events-none absolute top-1/2 right-2.5 size-4 -translate-y-1/2 text-muted-foreground"
          />
        </div>

        <div
          v-if="!compact"
          role="group"
          aria-label="视图切换"
          class="inline-flex h-11 shrink-0 items-center gap-0.5 rounded-lg border border-input bg-card p-[3px]"
        >
          <button
            type="button"
            :aria-pressed="viewMode === 'grid'"
            title="画廊视图"
            :class="[
              'inline-flex h-9 items-center gap-1.5 rounded-[5px] px-3 text-[13px] font-medium transition-colors',
              viewMode === 'grid'
                ? 'bg-foreground font-semibold text-background'
                : 'text-secondary-foreground hover:bg-secondary hover:text-foreground',
            ]"
            @click="viewMode = 'grid'"
          >
            <LayoutGrid class="size-3.5" aria-hidden="true" />
            <span>画廊</span>
          </button>
          <button
            type="button"
            :aria-pressed="viewMode === 'list'"
            title="紧凑清单视图"
            :class="[
              'inline-flex h-9 items-center gap-1.5 rounded-[5px] px-3 text-[13px] font-medium transition-colors',
              viewMode === 'list'
                ? 'bg-foreground font-semibold text-background'
                : 'text-secondary-foreground hover:bg-secondary hover:text-foreground',
            ]"
            @click="viewMode = 'list'"
          >
            <List class="size-3.5" aria-hidden="true" />
            <span>清单</span>
          </button>
        </div>
      </div>
    </div>
  </section>

  <div v-if="!failure" ref="library" class="mx-auto w-full max-w-7xl px-4 pt-3.5 pb-14 sm:pt-5 sm:pb-16 xl:px-6">
    <section
      v-if="designs?.length === 0"
      class="studio-card mx-auto mt-6 flex max-w-xl flex-col items-center gap-3.5 rounded-2xl border border-border bg-card px-5 py-9 text-center sm:px-8 sm:py-12"
    >
      <div class="studio-plinth-mini grid size-20 place-items-center rounded-2xl border border-border text-secondary-foreground">
        <FolderOpen aria-hidden="true" class="size-8" />
      </div>
      <h2 class="mt-1 text-lg font-semibold text-foreground sm:text-xl">还没有保存的设计</h2>
      <p class="max-w-sm text-sm leading-relaxed text-muted-foreground">
        挑一款裁判哨、裁判服或赛事装备开始定制。保存后的作品会沉淀在这里，随时续编或导出效果图与制版资料。
      </p>
      <div class="mt-1 grid w-full grid-cols-1 gap-2.5 rounded-[10px] border border-border bg-secondary p-3.5 text-left sm:grid-cols-3">
        <div>
          <p class="text-xs font-semibold text-foreground">选款与规格</p>
          <p class="mt-0.5 text-[11px] leading-snug text-muted-foreground">挑选支持定制的装备与尺码</p>
        </div>
        <div>
          <p class="text-xs font-semibold text-foreground">画布排图文</p>
          <p class="mt-0.5 text-[11px] leading-snug text-muted-foreground">添加队徽、文字并实时预览</p>
        </div>
        <div>
          <p class="text-xs font-semibold text-foreground">保存与导出</p>
          <p class="mt-0.5 text-[11px] leading-snug text-muted-foreground">云端多版本留存与制版导出</p>
        </div>
      </div>
      <Button as-child class="mt-2 min-h-11 px-6 font-semibold">
        <RouterLink to="/products">去选商品 <ArrowRight aria-hidden="true" /></RouterLink>
      </Button>
    </section>

    <template v-else>
      <div class="mb-3 flex min-h-9 flex-wrap items-center justify-between gap-2 text-[13px] text-muted-foreground sm:mb-4">
        <div class="flex flex-wrap items-center gap-2">
          <span role="status" class="tabular-nums">
            <template v-if="!designs">正在加载我的设计…</template>
            <template v-else-if="isFiltering">
              找到 <strong class="font-semibold text-foreground">{{ filtered.length }}</strong> / {{ designs.length }} 份作品
            </template>
            <template v-else>
              共 <strong class="font-semibold text-foreground">{{ designs.length }}</strong> 份作品
            </template>
          </span>
          <button
            v-if="designs && keyword.trim()"
            type="button"
            aria-label="清除关键词筛选"
            title="点击移除关键词筛选"
            class="inline-flex min-h-11 items-center gap-1 rounded-full border border-input bg-card px-3 text-xs text-secondary-foreground transition-colors hover:border-foreground hover:text-foreground sm:min-h-9 sm:px-3"
            @click="clearKeyword"
          >
            <span>关键词：{{ keyword.trim() }}</span>
            <X class="size-3.5 shrink-0" aria-hidden="true" />
          </button>
          <button
            v-if="designs && selectedProductLabel"
            type="button"
            aria-label="清除商品筛选"
            title="点击移除商品筛选"
            class="inline-flex min-h-11 items-center gap-1 rounded-full border border-input bg-card px-3 text-xs text-secondary-foreground transition-colors hover:border-foreground hover:text-foreground sm:min-h-9 sm:px-3"
            @click="productId = ''"
          >
            <span>商品：{{ selectedProductLabel }}</span>
            <X class="size-3.5 shrink-0" aria-hidden="true" />
          </button>
        </div>

        <div class="flex items-center gap-2">
          <Button
            v-if="designs && isFiltering && filtered.length > 0"
            variant="ghost"
            class="min-h-11 px-2 text-[13px] font-medium text-foreground underline underline-offset-4"
            @click="clearFilters"
          >
            清除筛选
          </Button>

          <div
            v-if="compact && designs?.length"
            role="group"
            aria-label="手机端视图切换"
            class="inline-flex items-center gap-0.5 rounded-[7px] border border-input bg-card p-0.5"
          >
            <button
              type="button"
              aria-label="双列画廊视图"
              title="双列画廊"
              :aria-pressed="viewMode === 'grid'"
              :class="[
                'grid size-11 place-items-center rounded-[5px] transition-colors',
                viewMode === 'grid' ? 'bg-foreground text-background' : 'text-secondary-foreground',
              ]"
              @click="viewMode = 'grid'"
            >
              <LayoutGrid class="size-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              aria-label="单列清单视图"
              title="单列清单"
              :aria-pressed="viewMode === 'list'"
              :class="[
                'grid size-11 place-items-center rounded-[5px] transition-colors',
                viewMode === 'list' ? 'bg-foreground text-background' : 'text-secondary-foreground',
              ]"
              @click="viewMode = 'list'"
            >
              <List class="size-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>

      <LoadingBlock v-if="!designs" busy label="正在加载我的设计">
        <div class="grid grid-cols-1 gap-3 min-[380px]:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-4 sm:gap-5">
          <div
            v-for="placeholder in 8"
            :key="placeholder"
            data-slot="skeleton"
            class="flex min-w-0 flex-col overflow-hidden rounded-xl border border-border bg-card motion-safe:animate-pulse"
          >
            <div class="studio-plinth aspect-4/3 border-b border-border" />
            <div class="flex-1 p-3.5">
              <div class="h-4 w-3/4 rounded-sm bg-muted" />
              <div class="mt-2 h-3.5 w-1/2 rounded-sm bg-muted" />
              <div class="mt-3 h-3 w-2/5 rounded-sm bg-muted" />
            </div>
            <div class="flex items-center gap-1.5 border-t border-border/60 p-2.5">
              <div class="h-11 flex-1 rounded-lg bg-muted sm:h-9" />
              <div class="size-11 rounded-lg bg-muted sm:size-9" />
            </div>
          </div>
        </div>
      </LoadingBlock>

      <section
        v-else-if="!filtered.length"
        class="studio-card mx-auto mt-6 flex max-w-md flex-col items-center gap-3 rounded-2xl border border-border bg-card px-6 py-10 text-center"
      >
        <div class="studio-plinth-mini grid size-16 place-items-center rounded-2xl border border-border text-muted-foreground">
          <SearchX aria-hidden="true" class="size-7" />
        </div>
        <h2 class="text-lg font-semibold text-foreground">没有匹配的设计</h2>
        <p class="text-sm text-muted-foreground">当前筛选条件下未找到作品，可以调整关键词或清除筛选条件。</p>
        <Button variant="outline" class="mt-1 min-h-11" @click="clearFilters">清除筛选</Button>
      </section>

      <ul
        v-else-if="viewMode === 'list'"
        class="studio-card divide-y divide-border rounded-xl border border-border bg-card"
      >
        <li
          v-for="design in visibleDesigns"
          :key="design.id"
          class="grid grid-cols-[60px_minmax(0,1fr)] items-start gap-x-3 gap-y-2.5 p-3.5 transition-colors first:rounded-t-xl last:rounded-b-xl hover:bg-secondary/60 sm:grid-cols-[60px_minmax(0,1.8fr)_minmax(0,1.1fr)_auto] sm:items-center sm:gap-4 sm:px-4"
        >
          <DesignThumbnail
            :ref="el => bindThumbRef(design.id, el)"
            compact
            external-retry
            :to="{ name: 'saved-design', params: { designId: design.id } }"
            :owner="thumbnailOwner"
            :id="design.id"
            :revision="design.revision"
            :image="design.image"
            :name="design.designName"
            class="row-span-2 sm:row-span-1"
            @denied="accessDenied"
            @preview="setPreview(design.id, $event)"
            @status="setThumbStatus(design.id, $event)"
          />

          <div class="min-w-0">
            <div class="flex items-center gap-2">
              <RouterLink
                :to="{ name: 'saved-design', params: { designId: design.id } }"
                class="min-w-0 hover:underline hover:underline-offset-3"
              >
                <h2 class="line-clamp-2 text-sm font-semibold text-foreground sm:truncate sm:text-[15px]">
                  {{ design.designName }}
                </h2>
              </RouterLink>
              <span
                v-if="!design.listed"
                class="inline-flex shrink-0 items-center gap-1 rounded-md border border-warn-border bg-warn-soft px-2 py-0.5 text-xs font-semibold text-warn"
              >
                <AlertTriangle class="size-3.5" aria-hidden="true" />
                商品已下架
              </span>
            </div>
            <p class="mt-0.5 truncate text-xs text-secondary-foreground sm:text-[13px]">
              {{ specLine(design.designName, design.name, design.label) }}
            </p>
            <div
              v-if="thumbStatuses[design.id]?.canRetry && thumbnailOwner"
              class="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-warn"
            >
              <span class="inline-flex items-center gap-1">
                <AlertTriangle class="size-3.5 shrink-0" aria-hidden="true" />
                {{ thumbStatuses[design.id]?.caption || '缩略图暂不可用' }}
              </span>
              <Button
                type="button"
                variant="outline"
                :aria-label="'重试缩略图：' + design.designName"
                class="min-h-11 gap-1 rounded-md px-2.5 text-xs sm:min-h-7"
                @click="retryListThumb(design.id)"
              >
                <RotateCw class="size-3.5" aria-hidden="true" />
                重试
              </Button>
            </div>
          </div>

          <p class="text-xs whitespace-nowrap tabular-nums text-muted-foreground sm:text-[13px]">
            修订 {{ design.revision }} · 更新于 {{ design.time }}
          </p>

          <div class="col-span-2 flex items-center gap-1.5 sm:col-span-1 sm:justify-end">
            <Button v-if="usage?.trashEnabled" variant="ghost" size="icon" :aria-label="'删除 ' + design.designName" class="shrink-0 text-muted-foreground hover:text-destructive" @click="trash?.confirmDelete(design)">
              <Trash2 class="size-4" aria-hidden="true" />
            </Button>
            <DesignCardActions
              :design="design"
              :compact="compact"
              :preview-url="previewUrls[design.id]"
              @download="openDownload"
            />
          </div>
        </li>
      </ul>

      <ul
        v-else
        class="grid grid-cols-1 gap-3 min-[380px]:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-4 sm:gap-5"
      >
        <li
          v-for="design in visibleDesigns"
          :key="design.id"
          class="studio-card flex min-w-0 flex-col wrap-anywhere rounded-xl border border-border bg-card"
        >
          <DesignThumbnail
            plinth
            :listed="design.listed"
            :to="{ name: 'saved-design', params: { designId: design.id } }"
            :owner="thumbnailOwner"
            :id="design.id"
            :revision="design.revision"
            :image="design.image"
            :name="design.designName"
            @denied="accessDenied"
            @preview="setPreview(design.id, $event)"
          />

          <div class="flex min-w-0 flex-1 flex-col px-3 pt-3 pb-2.5 sm:px-3.5 sm:pt-3.5 sm:pb-3">
            <RouterLink
              :to="{ name: 'saved-design', params: { designId: design.id } }"
              class="block min-w-0 hover:underline hover:underline-offset-3"
            >
              <h2 class="line-clamp-2 text-sm leading-snug font-semibold text-foreground sm:text-[15px]">
                {{ design.designName }}
              </h2>
            </RouterLink>
            <p class="mt-1 truncate text-xs text-secondary-foreground sm:text-[13px]">
              {{ specLine(design.designName, design.name, design.label) }}
            </p>
            <p class="mt-auto flex flex-col gap-0.5 pt-2 text-xs tabular-nums text-muted-foreground sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-1.5 sm:pt-2.5">
              <span class="whitespace-nowrap">修订 {{ design.revision }}</span>
              <span class="hidden sm:inline" aria-hidden="true">·</span>
              <span class="whitespace-nowrap">更新于 {{ design.time }}</span>
            </p>
          </div>

          <div class="flex items-center gap-1.5 border-t border-border/60 p-2 sm:px-3 sm:py-2.5">
            <Button v-if="usage?.trashEnabled" variant="ghost" size="icon" :aria-label="'删除 ' + design.designName" class="shrink-0 text-muted-foreground hover:text-destructive" @click="trash?.confirmDelete(design)">
              <Trash2 class="size-4" aria-hidden="true" />
            </Button>
            <DesignCardActions
              :design="design"
              :compact="compact"
              :preview-url="previewUrls[design.id]"
              @download="openDownload"
            />
          </div>
        </li>
      </ul>

      <div v-if="remainingCount > 0" class="mt-7 flex justify-center">
        <Button variant="outline" class="min-h-11 px-6" @click="visibleCount += pageSize">
          加载更多（还有 {{ remainingCount }} 份）
        </Button>
      </div>
    </template>
  </div>

  <EffectDialog v-if="account" :key="account" ref="downloads" @denied="accessDenied" @stale="refresh" />
</template>
