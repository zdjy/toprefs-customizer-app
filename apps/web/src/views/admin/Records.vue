<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useMediaQuery } from '@vueuse/core'
import type { AdminAction, AdminOutcome, AdminRecord } from '@toprefs-customizer/contracts'
import {
  AlertCircle,
  AlertTriangle,
  Check,
  CheckCircle2,
  ClipboardList,
  Copy,
  RefreshCw,
} from 'lucide-vue-next'
import { records, type Operator } from '@/api/admin'
import { ApiRequestError } from '@/api/client'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { BusyButton, LoadingBlock, useNotice } from '@/components/ui/feedback'

type OutcomeFilter = 'all' | 'succeeded' | 'issues'

const props = defineProps<{ user: Operator }>()
const emit = defineEmits<{ denied: [] }>()

const notice = useNotice()
const desktop = useMediaQuery('(min-width: 1024px)')
const rows = ref<AdminRecord[]>([])
const loaded = ref(false)
const busy = ref(false)
const error = ref('')
const actionFilter = ref<AdminAction | 'all'>('all')
const outcomeFilter = ref<OutcomeFilter>('all')
const copiedKey = ref('')
let copyTimer: ReturnType<typeof setTimeout> | undefined
let alive = true
let requestToken = 0
const pageSize = 30

function sameOperator(snapshot: Operator) {
  return alive && props.user.owner === snapshot.owner && props.user.version === snapshot.version
}
const visibleCount = ref(pageSize)

function reasonLabel(reason: string) {
  if (reason === 'trash') return '删除'
  if (reason === 'restore') return '恢复'
  return reason
}
const actions: Record<AdminAction, string> = {
  initialize: '绑定负责人',
  grant: '授予权限',
  revoke: '撤销权限',
  limits: '调整份数',
  download: '下载文件',
  draft: '保存商品草稿',
  asset: '上传草稿素材',
  preview: '预览草稿',
  policy: '调整编辑上限',
  check: '商品发布检查',
  publish: '发布商品',
  availability: '商品上下架',
  design: '设计删除与恢复',
}

const outcomes: Record<AdminOutcome, string> = {
  succeeded: '成功',
  denied: '拒绝',
  failed: '失败',
}

const filtered = computed(() =>
  rows.value.filter(row => {
    if (actionFilter.value !== 'all' && row.action !== actionFilter.value) return false
    if (outcomeFilter.value === 'succeeded' && row.outcome !== 'succeeded') return false
    if (outcomeFilter.value === 'issues' && row.outcome === 'succeeded') return false
    return true
  }),
)

const visible = computed(() => filtered.value.slice(0, visibleCount.value))
const remainingCount = computed(() => Math.max(0, filtered.value.length - visibleCount.value))
const hasFilter = computed(() => actionFilter.value !== 'all' || outcomeFilter.value !== 'all')
const issueCount = computed(() => rows.value.filter(row => row.outcome !== 'succeeded').length)

watch([actionFilter, outcomeFilter], () => {
  visibleCount.value = pageSize
})

function formatTime(iso: string) {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return date.toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  })
}

function formatTarget(target: string) {
  return target === 'default' ? '全站默认' : target
}

function clearFilters() {
  actionFilter.value = 'all'
  outcomeFilter.value = 'all'
}

async function copyCorrelation(value: string) {
  try {
    await navigator.clipboard.writeText(value)
    if (!alive) return
    copiedKey.value = value
    notice.toast('admin-copy-' + Date.now(), '已复制关联号。')
    clearTimeout(copyTimer)
    copyTimer = setTimeout(() => {
      if (alive && copiedKey.value === value) copiedKey.value = ''
    }, 1800)
  } catch {
    if (alive) notice.toast('admin-copy-fail-' + Date.now(), '当前环境无法自动复制，请手动选中关联号。')
  }
}

onBeforeUnmount(() => {
  alive = false
  requestToken++
  clearTimeout(copyTimer)
})

async function refresh() {
  if (busy.value) return
  const token = ++requestToken
  const snapshot = { ...props.user }
  busy.value = true
  error.value = ''
  try {
    const result = (await records(snapshot)).items
    if (token !== requestToken || !sameOperator(snapshot)) return
    rows.value = result
    loaded.value = true
  } catch (cause) {
    if (token !== requestToken || !sameOperator(snapshot)) return
    if (cause instanceof ApiRequestError && [401, 403].includes(cause.status ?? 0)) emit('denied')
    else error.value = '记录读取失败，请刷新重试。'
  } finally {
    if (token === requestToken && sameOperator(snapshot)) busy.value = false
  }
}

onMounted(() => { void refresh() })
</script>

<template>
  <section class="space-y-4">
    <div class="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
      <div class="flex flex-wrap items-baseline gap-2.5">
        <h2 class="text-lg font-semibold text-foreground">近 180 天操作记录</h2>
        <span aria-live="polite" class="text-sm text-muted-foreground tabular-nums">
          {{ hasFilter ? `匹配 ${filtered.length} / 共 ${rows.length} 条` : `共 ${rows.length} 条 · 只读` }}
        </span>
      </div>

      <div class="flex flex-wrap items-center gap-2">
        <select
          v-model="actionFilter"
          aria-label="按操作类型筛选"
          class="h-11 rounded-lg border border-input bg-card px-3 text-sm text-foreground"
        >
          <option value="all">全部操作</option>
          <option v-for="(label, key) in actions" :key="key" :value="key">{{ label }}</option>
        </select>

        <div class="flex items-center gap-1.5" role="group" aria-label="按操作结果筛选">
          <Button
            type="button"
            variant="outline"
            :aria-pressed="outcomeFilter === 'all'"
            class="min-h-11 bg-card px-3 text-xs"
            @click="outcomeFilter = 'all'"
          >
            全部
          </Button>
          <Button
            type="button"
            variant="outline"
            :aria-pressed="outcomeFilter === 'succeeded'"
            class="min-h-11 bg-card px-3 text-xs"
            @click="outcomeFilter = 'succeeded'"
          >
            成功
          </Button>
          <Button
            type="button"
            variant="outline"
            :aria-pressed="outcomeFilter === 'issues'"
            class="min-h-11 bg-card px-3 text-xs"
            @click="outcomeFilter = 'issues'"
          >
            拒绝与失败 ({{ issueCount }})
          </Button>
        </div>

        <BusyButton variant="outline" :busy="busy" pending="刷新中…" class="min-w-22 bg-card" @click="refresh">
          <RefreshCw class="size-4" aria-hidden="true" />
          <span>刷新</span>
        </BusyButton>
      </div>
    </div>

    <Alert v-if="error" variant="destructive" class="border-primary-border bg-primary-soft">
      <AlertCircle aria-hidden="true" />
      <AlertTitle>记录读取失败</AlertTitle>
      <AlertDescription class="flex flex-wrap items-center justify-between gap-3">
        <span>{{ error }}</span>
        <Button type="button" variant="outline" class="min-h-11 bg-card text-foreground" :disabled="busy" @click="refresh">
          重试
        </Button>
      </AlertDescription>
    </Alert>

    <LoadingBlock :busy="busy && !loaded" label="正在读取近 180 天操作记录" :rows="5">
      <div class="admin-surface divide-y divide-border rounded-xl border border-border bg-card">
        <div v-for="row in 5" :key="row" class="flex items-center justify-between gap-4 p-4">
          <span class="h-4 w-36 rounded-sm bg-muted" />
          <span class="h-5 w-28 rounded-sm bg-muted" />
          <span class="hidden h-4 w-48 rounded-sm bg-muted lg:block" />
        </div>
      </div>
    </LoadingBlock>

    <div
      v-if="loaded && !visible.length && !error"
      role="status"
      class="admin-surface flex flex-col items-center gap-3 rounded-xl border border-border bg-card px-6 py-14 text-center"
    >
      <div class="grid size-11 place-items-center rounded-lg bg-secondary text-muted-foreground">
        <ClipboardList class="size-5" aria-hidden="true" />
      </div>
      <p class="text-sm font-medium text-foreground">
        {{ hasFilter ? '没有符合筛选条件的操作记录' : '暂无操作记录' }}
      </p>
      <Button v-if="hasFilter" type="button" variant="outline" class="min-h-11 bg-card" @click="clearFilters">
        清空筛选
      </Button>
    </div>

    <div v-else-if="visible.length" class="admin-surface overflow-hidden rounded-xl border border-border bg-card">
      <table v-if="desktop" class="w-full border-collapse text-left text-sm">
        <thead>
          <tr class="border-b border-border bg-secondary/70 text-xs font-medium text-muted-foreground">
            <th scope="col" class="w-44 py-3 pr-3 pl-4">时间</th>
            <th scope="col" class="w-44 px-3 py-3">动作与结果</th>
            <th scope="col" class="w-32 px-3 py-3">操作账号</th>
            <th scope="col" class="px-3 py-3">目标对象</th>
            <th scope="col" class="w-60 py-3 pr-4 pl-3">关联号</th>
          </tr>
        </thead>
        <tbody class="divide-y divide-border">
          <tr v-for="row in visible" :key="row.correlation + ':' + row.createdAt" class="transition-colors hover:bg-secondary/40">
            <td class="py-3 pr-3 pl-4 text-xs text-muted-foreground tabular-nums">
              <time :datetime="row.createdAt">{{ formatTime(row.createdAt) }}</time>
            </td>
            <td class="px-3 py-3">
              <span
                class="inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs font-medium"
                :class="row.outcome === 'succeeded'
                  ? 'border-ok-border bg-ok-soft text-ok'
                  : row.outcome === 'denied'
                    ? 'border-warn-border bg-warn-soft text-warn'
                    : 'border-primary-border bg-primary-soft text-destructive'"
              >
                <CheckCircle2 v-if="row.outcome === 'succeeded'" class="size-3.5 shrink-0" aria-hidden="true" />
                <AlertTriangle v-else-if="row.outcome === 'denied'" class="size-3.5 shrink-0" aria-hidden="true" />
                <AlertCircle v-else class="size-3.5 shrink-0" aria-hidden="true" />
                <span>{{ actions[row.action] }} · {{ outcomes[row.outcome] }}{{ row.reason ? ' · ' + reasonLabel(row.reason) : '' }}</span>
              </span>
            </td>
            <td class="px-3 py-3 font-medium text-foreground tabular-nums">账号 {{ row.actor }}</td>
            <td class="px-3 py-3 break-words text-secondary-foreground tabular-nums">{{ formatTarget(row.target) }}</td>
            <td class="py-2 pr-3 pl-3">
              <div class="flex items-center gap-1">
                <span class="min-w-0 flex-1 truncate font-mono text-xs text-muted-foreground" :title="row.correlation">
                  {{ row.correlation }}
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  class="size-11 shrink-0 text-muted-foreground hover:text-foreground"
                  :aria-label="'复制关联号 ' + row.correlation"
                  title="复制关联号"
                  @click="copyCorrelation(row.correlation)"
                >
                  <Check v-if="copiedKey === row.correlation" class="size-4 text-ok" aria-hidden="true" />
                  <Copy v-else class="size-4" aria-hidden="true" />
                </Button>
              </div>
            </td>
          </tr>
        </tbody>
      </table>

      <ol v-else class="divide-y divide-border text-sm">
        <li v-for="row in visible" :key="row.correlation + ':' + row.createdAt" class="space-y-2.5 p-4">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <span
              class="inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs font-medium"
              :class="row.outcome === 'succeeded'
                ? 'border-ok-border bg-ok-soft text-ok'
                : row.outcome === 'denied'
                  ? 'border-warn-border bg-warn-soft text-warn'
                  : 'border-primary-border bg-primary-soft text-destructive'"
            >
              <CheckCircle2 v-if="row.outcome === 'succeeded'" class="size-3.5 shrink-0" aria-hidden="true" />
              <AlertTriangle v-else-if="row.outcome === 'denied'" class="size-3.5 shrink-0" aria-hidden="true" />
              <AlertCircle v-else class="size-3.5 shrink-0" aria-hidden="true" />
              <span>{{ actions[row.action] }} · {{ outcomes[row.outcome] }}{{ row.reason ? ' · ' + reasonLabel(row.reason) : '' }}</span>
            </span>
            <time :datetime="row.createdAt" class="text-xs text-muted-foreground tabular-nums">
              {{ formatTime(row.createdAt) }}
            </time>
          </div>
          <p class="break-words text-foreground tabular-nums">
            操作账号 {{ row.actor }} · 目标 {{ formatTarget(row.target) }}
          </p>
          <div class="flex items-center gap-2 rounded-md bg-secondary/70 py-1 pr-1 pl-2.5">
            <span class="min-w-0 flex-1 break-all font-mono text-xs text-muted-foreground">关联号 {{ row.correlation }}</span>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              class="size-11 shrink-0 text-muted-foreground hover:text-foreground"
              :aria-label="'复制关联号 ' + row.correlation"
              title="复制关联号"
              @click="copyCorrelation(row.correlation)"
            >
              <Check v-if="copiedKey === row.correlation" class="size-4 text-ok" aria-hidden="true" />
              <Copy v-else class="size-4" aria-hidden="true" />
            </Button>
          </div>
        </li>
      </ol>
    </div>

    <div v-if="remainingCount > 0" class="flex justify-center pt-1">
      <Button type="button" variant="outline" class="min-h-11 bg-card px-5" @click="visibleCount += pageSize">
        显示更多（剩余 {{ remainingCount }} 条）
      </Button>
    </div>
  </section>
</template>
