<script setup lang="ts">
import { computed, onMounted, ref, shallowRef, watch } from 'vue'
import { RouterLink, useRouter } from 'vue-router'
import { useEventListener, useMediaQuery } from '@vueuse/core'
import { ArrowRight, Download, FileDown, FolderOpen, ImageDown, Search, SearchX } from 'lucide-vue-next'
import { ApiRequestError } from '@/api/client'
import { designUsage, listDesigns } from '@/api/designs/library'
import { Alert, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { ActionPicker, LoadingBlock } from '@/components/ui/feedback'
import { useSessionStore } from '@/stores/session'
import EffectDialog from './editor/components/EffectDialog.vue'
import DesignThumbnail from './DesignThumbnail.vue'

const session = useSessionStore()
const router = useRouter()
const downloads = ref<InstanceType<typeof EffectDialog>>()
const downloadActions = ['下载效果图', '下载制版资料'] as const
const compact = useMediaQuery('(max-width: 767px)')
const account = computed(() => session.state?.status === 'authenticated' ? session.state.id : '')
const designs = shallowRef<Awaited<ReturnType<typeof listDesigns>>>()
const failure = ref('')
const pageSize = 12
const header = ref<HTMLElement>()
const library = ref<HTMLElement>()
let deniedOwner: string | undefined
const visibleCount = ref(pageSize)
const usage = shallowRef<Awaited<ReturnType<typeof designUsage>> | null>()
const keyword = ref('')
const productId = ref('')
const sortOrder = ref<'newest' | 'oldest'>('newest')
const products = computed(() => {
  const options = new Map<string, string>()
  for (const item of designs.value ?? []) {
    if (!options.has(item.productId)) options.set(item.productId, item.name)
  }
  return options
})
const filtered = computed(() => {
  const query = keyword.value.trim().toLowerCase()
  const matches = (designs.value ?? []).filter(item =>
    (!productId.value || item.productId === productId.value) && item.designName.toLowerCase().includes(query))
  const direction = sortOrder.value === 'oldest' ? 1 : -1
  return matches.sort((a, b) => direction * (a.updatedAt - b.updatedAt))
})
const visibleDesigns = computed(() => filtered.value.slice(0, visibleCount.value))
watch([keyword, productId, sortOrder], () => { visibleCount.value = pageSize })

function clearFilters() {
  keyword.value = ''
  productId.value = ''
}

const thumbnailOwner = computed(() => session.busy ? '' : account.value)

function download(item: typeof downloadActions[number], design: Awaited<ReturnType<typeof listDesigns>>[number]) {
  if (!account.value || session.busy) return
  void downloads.value?.open(item === '下载效果图' ? 'effect' : 'production', {
    owner: account.value, designId: design.id, revision: design.revision, name: design.designName,
  })
}

function accessDenied(owner: string) {
  if (session.state?.status !== 'authenticated' || session.state.id !== owner) return
  deniedOwner = owner
  designs.value = undefined
  void session.refresh()
}

function refresh() {
  deniedOwner = undefined
  void session.refresh()
}

onMounted(refresh)
useEventListener(window, 'focus', refresh)

watch([() => session.state, () => session.busy], async ([state, busy], [previous], cleanup) => {
  // 窗口重新聚焦可能发生在按下和松开之间，同账号复核时保留正在操作的链接。
  if (state?.status !== 'authenticated' || previous?.status !== 'authenticated' || state.id !== previous.id) {
    designs.value = undefined
    usage.value = undefined
    clearFilters()
    sortOrder.value = 'newest'
    visibleCount.value = pageSize
  } else if (busy && ![header.value, library.value].some(area => area?.querySelector(':is(a, button):is(:hover, :active, :focus)'))) {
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
  cleanup(() => { current = false })
  usage.value = undefined
  void designUsage(state.id).then(result => {
    if (current) usage.value = result
  }).catch(error => {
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
}, { flush: 'sync' })
</script>

<template>
  <div ref="header" class="mb-6 flex flex-wrap items-center justify-between gap-3">
    <h1 class="text-2xl font-bold tracking-tight sm:text-3xl">我的设计</h1>
    <div class="flex flex-wrap items-center gap-3">
      <div v-if="designs && thumbnailOwner" class="flex flex-col gap-1 text-sm text-muted-foreground">
        <template v-if="usage">
          <span data-testid="design-usage" class="tabular-nums">已用 {{ usage.used }} / {{ usage.limit }} 份</span>
          <progress :value="usage.used" :max="usage.limit" aria-label="设计份数使用情况"
            :aria-valuetext="`已用 ${usage.used} / ${usage.limit} 份`"
            class="h-1.5 w-28 appearance-none overflow-hidden rounded-full bg-input/30 [&::-webkit-progress-bar]:bg-input/30 [&::-webkit-progress-value]:bg-foreground [&::-moz-progress-bar]:bg-foreground" />
        </template>
        <Button v-else-if="usage === null" variant="ghost" size="sm" @click="refresh">重新获取份数</Button>
        <span v-else>正在读取份数…</span>
      </div>
      <Button v-if="designs?.length" as-child class="min-h-11">
        <RouterLink to="/products">去选商品 <ArrowRight aria-hidden="true" /></RouterLink>
      </Button>
    </div>
  </div>
  <p v-if="designs && thumbnailOwner && usage && usage.used >= usage.limit" role="status" class="mb-4 text-sm text-primary">
    保存份数已满，仍可更新已有作品。新增作品前请联系管理员提高上限。
  </p>
  <Alert v-if="failure" class="flex flex-wrap items-center justify-between gap-3 p-4">
    <AlertTitle>{{ failure }}</AlertTitle>
    <Button variant="outline" class="min-h-11" @click="refresh">重试</Button>
  </Alert>
  <div v-else-if="designs?.length === 0" class="flex flex-col items-center gap-4 py-20 text-center">
    <FolderOpen aria-hidden="true" class="size-12 text-muted-foreground" />
    <h2 class="text-lg font-semibold">还没有保存的设计</h2>
    <Button as-child class="min-h-11 px-6">
      <RouterLink to="/products">去选商品 <ArrowRight aria-hidden="true" /></RouterLink>
    </Button>
  </div>
  <div v-else ref="library">
    <div class="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(9rem,15rem)_10rem]">
      <label class="col-span-2 flex min-h-11 min-w-0 items-center gap-2 rounded-md border border-input bg-card px-3 focus-within:ring-2 focus-within:ring-ring sm:col-span-1">
        <Search aria-hidden="true" class="size-4 shrink-0 text-muted-foreground" />
        <input v-model="keyword" :disabled="!designs" aria-label="搜索设计名称" placeholder="搜索设计名称" type="search" class="min-w-0 flex-1 bg-transparent text-base outline-none sm:text-sm" />
      </label>
      <select v-model="productId" :disabled="!designs" aria-label="按商品筛选" class="min-h-11 min-w-0 rounded-md border border-input bg-card px-3 text-sm">
        <option value="">全部商品</option>
        <option v-for="[id, name] in products" :key="id" :value="id">{{ name }} · {{ id }}</option>
      </select>
      <select v-model="sortOrder" :disabled="!designs" aria-label="按更新时间排序" class="min-h-11 min-w-0 rounded-md border border-input bg-card px-3 text-sm">
        <option value="newest">最近更新</option>
        <option value="oldest">最早更新</option>
      </select>
    </div>
    <LoadingBlock v-if="!designs" busy label="正在加载我的设计">
      <div class="grid grid-cols-1 gap-4 min-[380px]:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        <div v-for="placeholder in pageSize" :key="placeholder" data-slot="skeleton" class="min-w-0 rounded-xl border border-border bg-card p-3 motion-safe:animate-pulse">
          <div class="aspect-square rounded-lg bg-secondary" />
          <div class="mt-3 h-4 w-3/4 rounded-sm bg-muted" />
          <div class="mt-3 h-3 w-1/2 rounded-sm bg-muted" />
          <div class="mt-4 h-11 rounded-md bg-muted" />
        </div>
      </div>
    </LoadingBlock>
    <div v-else-if="!filtered.length" class="flex flex-col items-center gap-3 py-16 text-center">
      <SearchX aria-hidden="true" class="size-10 text-muted-foreground" />
      <h2 class="text-lg font-semibold">没有匹配的设计</h2>
      <Button variant="outline" class="min-h-11" @click="clearFilters">清除筛选</Button>
    </div>
    <div v-else-if="productId || keyword.trim()" class="mb-4 flex items-center justify-between text-sm">
      <span role="status">找到 {{ filtered.length }} 份设计</span>
      <Button variant="ghost" @click="clearFilters">清除筛选</Button>
    </div>
    <ul v-if="filtered.length" class="grid grid-cols-1 gap-x-4 gap-y-8 min-[380px]:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
      <li v-for="design in visibleDesigns" :key="design.id" class="min-w-0 wrap-anywhere rounded-xl border border-border bg-card p-3">
        <DesignThumbnail :owner="thumbnailOwner" :id="design.id" :revision="design.revision" :image="design.image" :name="design.designName" @denied="accessDenied" />
        <h2 class="mt-3 font-semibold">{{ design.designName }}</h2>
        <span v-if="!design.listed" class="mt-2 inline-flex rounded-sm bg-muted px-2 py-1 text-xs text-muted-foreground">商品已下架</span>
        <p class="mt-1 text-sm">{{ design.name }} · {{ design.label || '无规格' }}</p>
        <p class="mt-2 text-xs tabular-nums text-muted-foreground">修订 {{ design.revision }} · 更新于 {{ design.time }}</p>
        <div class="mt-3 grid grid-cols-2 gap-x-2 gap-y-1">
          <div class="col-span-2 flex items-center gap-1">
            <Button as-child variant="outline" class="min-h-11 min-w-0 flex-1">
              <RouterLink :to="{ name: 'saved-design', params: { designId: design.id } }">
                {{ design.listed ? '继续编辑' : '只读查看' }}<span class="sr-only"> {{ design.designName }}</span>
              </RouterLink>
            </Button>
            <ActionPicker :label="'下载 ' + design.designName" :items="downloadActions" :compact="compact"
              class="[&>button]:size-11" @select="download($event, design)">
              <template #trigger><Download aria-hidden="true" /></template>
              <template #default="{ item }">
                <component :is="item === '下载效果图' ? ImageDown : FileDown" aria-hidden="true" />{{ item }}
              </template>
            </ActionPicker>
          </div>
          <template v-if="design.listed">
            <Button as-child variant="ghost" class="min-h-11">
              <RouterLink :to="{ name: 'saved-design', params: { designId: design.id }, query: { action: 'rename' } }">
                改名<span class="sr-only"> {{ design.designName }}</span>
              </RouterLink>
            </Button>
            <Button as-child variant="ghost" class="min-h-11">
              <RouterLink :to="{ name: 'saved-design', params: { designId: design.id }, query: { action: 'copy' } }">
                复制<span class="sr-only"> {{ design.designName }}</span>
              </RouterLink>
            </Button>
          </template>
        </div>
      </li>
    </ul>
    <Button v-if="visibleCount < filtered.length" class="mx-auto mt-8 flex min-h-11" variant="outline" @click="visibleCount += pageSize">加载更多</Button>
  </div>
  <EffectDialog v-if="account" :key="account" ref="downloads" @denied="accessDenied" @stale="refresh" />
</template>
