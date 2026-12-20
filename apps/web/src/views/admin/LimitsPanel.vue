<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import type { AdminAccount } from '@toprefs-customizer/contracts'
import {
  AlertCircle,
  CheckCircle2,
  RefreshCw,
  RotateCcw,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-vue-next'
import { accountList, updateLimit, type Operator } from '@/api/admin'
import { ApiRequestError } from '@/api/client'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { BusyButton, LoadingBlock } from '@/components/ui/feedback'

type LimitFilter = 'all' | 'custom' | 'default'

const props = defineProps<{ user: Operator }>()
const emit = defineEmits<{ denied: [] }>()

const data = ref<Awaited<ReturnType<typeof accountList>>>()
const loaded = ref(false)
const busy = ref(false)
const savingKey = ref<string>()
const error = ref('')
const statusMessage = ref('')
const keyword = ref('')
const filterMode = ref<LimitFilter>('all')
const drafts = reactive<Record<string, string | number>>({})
const pageSize = 20
const visibleCount = ref(pageSize)
let alive = true
let requestToken = 0

function sameOperator(snapshot: Operator) {
  return alive && props.user.owner === snapshot.owner && props.user.version === snapshot.version
}

onBeforeUnmount(() => {
  alive = false
  requestToken++
})

const roles: Record<AdminAccount['role'], string> = {
  owner: '负责人',
  administrator: '管理员',
  customer: '普通客户',
  pending: '待核实',
}

function keyOf(account: number | null) {
  return account === null ? 'default' : String(account)
}

function normalizeDraft(raw: string | number | undefined) {
  return raw == null ? '' : String(raw).trim()
}

function syncDrafts(
  snapshot: Awaited<ReturnType<typeof accountList>>,
  previous?: Awaited<ReturnType<typeof accountList>>,
  submitted?: { key: string; raw: string },
) {
  const prevDefault = previous?.limit
  if (!previous) {
    drafts.default = String(snapshot.limit)
  } else if (submitted?.key === 'default') {
    if (normalizeDraft(drafts.default) === submitted.raw) drafts.default = String(snapshot.limit)
  } else if (prevDefault !== undefined && normalizeDraft(drafts.default) === String(prevDefault)) {
    drafts.default = String(snapshot.limit)
  }

  for (const item of snapshot.items) {
    const key = keyOf(item.account)
    const nextValue = String(item.limit ?? snapshot.limit)
    if (!previous) {
      drafts[key] = nextValue
      continue
    }
    const prevItem = previous.items.find(entry => entry.account === item.account)
    const prevValue = prevItem ? String(prevItem.limit ?? previous.limit) : undefined
    if (submitted?.key === key) {
      if (normalizeDraft(drafts[key]) === submitted.raw) drafts[key] = nextValue
    } else if (prevValue === undefined || normalizeDraft(drafts[key]) === prevValue) {
      drafts[key] = nextValue
    }
  }
}

function parseLimit(raw: string | number | undefined) {
  const text = normalizeDraft(raw)
  if (!text) return null
  const value = Number(text)
  return Number.isSafeInteger(value) && value >= 1 && value <= 2147483647 ? value : null
}

function isDirty(account: number | null, current: number) {
  const raw = drafts[keyOf(account)]
  return raw !== undefined && normalizeDraft(raw) !== String(current)
}

function isInvalid(account: number | null) {
  const raw = drafts[keyOf(account)]
  return raw !== undefined && parseLimit(raw) === null
}

function resetDraft(account: number | null, current: number) {
  drafts[keyOf(account)] = String(current)
}

const customCount = computed(() => (data.value?.items ?? []).filter(item => item.limit !== null).length)
const followDefaultCount = computed(() => (data.value?.items.length ?? 0) - customCount.value)

const defaultPreview = computed(() => {
  if (!data.value) return ''
  const next = parseLimit(drafts.default)
  if (next === null || next === data.value.limit) return ''
  const direction = next < data.value.limit ? '调低' : '调高'
  return `将从 ${data.value.limit} 份${direction}为 ${next} 份，影响 ${followDefaultCount.value} 个跟随全站的账号（已有设计保留）。`
})

const filteredItems = computed(() => {
  const query = keyword.value.trim()
  return (data.value?.items ?? []).filter(item => {
    if (filterMode.value === 'custom' && item.limit === null) return false
    if (filterMode.value === 'default' && item.limit !== null) return false
    if (!query) return true
    return String(item.account).includes(query) || roles[item.role].includes(query)
  })
})

const visibleItems = computed(() => filteredItems.value.slice(0, visibleCount.value))
const remainingCount = computed(() => Math.max(0, filteredItems.value.length - visibleCount.value))

async function load() {
  if (busy.value) return
  const token = ++requestToken
  const snapshot = { ...props.user }
  const previous = data.value
  busy.value = true
  error.value = ''
  try {
    const result = await accountList(snapshot)
    if (token !== requestToken || !sameOperator(snapshot)) return
    data.value = result
    syncDrafts(result, previous)
    loaded.value = true
  } catch (cause) {
    if (token !== requestToken || !sameOperator(snapshot)) return
    if (cause instanceof ApiRequestError && [401, 403].includes(cause.status ?? 0)) emit('denied')
    else error.value = '未能读取保存份数设置，请刷新重试。'
  } finally {
    if (token === requestToken && sameOperator(snapshot)) busy.value = false
  }
}

async function save(account: number | null, restoreDefault = false) {
  if (busy.value) return
  const key = keyOf(account)
  const submittedRaw = normalizeDraft(drafts[key])
  const limit = restoreDefault ? null : parseLimit(drafts[key])
  if (!restoreDefault && limit === null) {
    error.value = '请输入 1 至 2,147,483,647 之间的整数份数。'
    return
  }
  const token = ++requestToken
  const snapshot = { ...props.user }
  const previous = data.value
  busy.value = true
  savingKey.value = key
  error.value = ''
  statusMessage.value = ''
  try {
    await updateLimit(snapshot, account, limit)
    if (token !== requestToken || !sameOperator(snapshot)) return
    const result = await accountList(snapshot)
    if (token !== requestToken || !sameOperator(snapshot)) return
    data.value = result
    syncDrafts(result, previous, { key, raw: submittedRaw })
    statusMessage.value = '保存份数已更新。'
  } catch (cause) {
    if (token !== requestToken || !sameOperator(snapshot)) return
    if (cause instanceof ApiRequestError && [401, 403].includes(cause.status ?? 0)) emit('denied')
    else if (cause instanceof ApiRequestError && [400, 404, 409].includes(cause.status ?? 0)) {
      error.value = '操作未能生效，已保留当前页面内容，请刷新后核对最新设置。'
    } else {
      error.value = '未能核对保存结果，请刷新后检查当前设置。'
    }
  } finally {
    if (token === requestToken && sameOperator(snapshot)) {
      busy.value = false
      savingKey.value = undefined
    }
  }
}

onMounted(() => { void load() })
</script>

<template>
  <section class="mx-auto max-w-5xl space-y-5">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div class="space-y-0.5">
        <h2 class="text-lg font-semibold text-foreground">保存份数</h2>
        <p class="text-sm text-muted-foreground">
          账号单独设置优先于全站默认。调低上限后保留已有设计，满额时仍可更新和下载。
        </p>
      </div>
      <BusyButton variant="outline" :busy="busy && !savingKey" pending="刷新中…" class="min-w-22 bg-card" @click="load()">
        <RefreshCw class="size-4" aria-hidden="true" />
        <span>刷新</span>
      </BusyButton>
    </div>

    <Alert v-if="error" variant="destructive" class="border-primary-border bg-primary-soft">
      <AlertCircle aria-hidden="true" />
      <AlertTitle>未能完成更新</AlertTitle>
      <AlertDescription class="flex flex-wrap items-center justify-between gap-3">
        <span>{{ error }}</span>
        <Button type="button" variant="outline" class="min-h-11 bg-card text-foreground" :disabled="busy" @click="load()">
          刷新核对
        </Button>
      </AlertDescription>
    </Alert>

    <div
      v-if="statusMessage"
      role="status"
      class="flex items-center gap-2 rounded-lg border border-ok-border bg-ok-soft px-3.5 py-2.5 text-sm font-medium text-ok"
    >
      <CheckCircle2 class="size-4 shrink-0" aria-hidden="true" />
      <span>{{ statusMessage }}</span>
    </div>

    <LoadingBlock :busy="busy && !loaded" label="正在读取保存份数设置" :rows="4">
      <div class="admin-surface space-y-4 rounded-xl border border-border bg-card p-5">
        <div class="h-5 w-40 rounded-sm bg-muted" />
        <div v-for="row in 3" :key="row" class="flex items-center justify-between gap-4 border-t border-border pt-4">
          <div class="space-y-2">
            <span class="block h-4 w-32 rounded-sm bg-muted" />
            <span class="block h-3.5 w-48 rounded-sm bg-muted" />
          </div>
          <span class="h-11 w-40 rounded-lg bg-muted" />
        </div>
      </div>
    </LoadingBlock>

    <template v-if="data">
      <form
        class="admin-surface rounded-xl border border-border-strong bg-card p-4 sm:p-5"
        @submit.prevent="save(null)"
      >
        <div class="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div class="space-y-1.5">
            <div class="flex flex-wrap items-center gap-2">
              <SlidersHorizontal class="size-4 text-primary" aria-hidden="true" />
              <label for="limit-default" class="text-base font-semibold text-foreground">全站默认</label>
              <span class="rounded-sm bg-secondary px-2 py-0.5 text-xs font-medium text-secondary-foreground tabular-nums">
                当前 {{ data.limit }} 份
              </span>
            </div>
            <p id="limit-default-hint" class="text-xs text-muted-foreground tabular-nums">
              适用于所有未单独设置的账号（当前 {{ followDefaultCount }} 个跟随全站，{{ customCount }} 个单独设置；范围 1 – 2,147,483,647）。
            </p>
            <p v-if="isInvalid(null)" id="limit-default-error" class="text-xs font-medium text-destructive">
              请输入 1 至 2,147,483,647 之间的整数。
            </p>
            <p v-else-if="defaultPreview" class="text-xs font-medium text-warn tabular-nums">{{ defaultPreview }}</p>
          </div>

          <div class="flex flex-wrap items-center gap-2">
            <div class="inline-flex items-center gap-1.5">
              <input
                id="limit-default"
                v-model="drafts.default"
                type="number"
                name="limit"
                min="1"
                max="2147483647"
                step="1"
                inputmode="numeric"
                required
                :disabled="savingKey === 'default'"
                :aria-invalid="isInvalid(null) || undefined"
                :aria-describedby="isInvalid(null) ? 'limit-default-hint limit-default-error' : 'limit-default-hint'"
                class="h-11 w-28 rounded-lg border border-input bg-card px-3 text-sm font-medium text-foreground tabular-nums aria-invalid:border-destructive"
              />
              <span class="text-xs text-muted-foreground select-none">份</span>
            </div>
            <BusyButton
              type="submit"
              :variant="isDirty(null, data.limit) ? 'default' : 'outline'"
              :busy="savingKey === 'default'"
              pending="保存中…"
              :disabled="busy || parseLimit(drafts.default) === null"
              class="min-w-18 px-4"
            >
              保存
            </BusyButton>
            <Button
              v-if="isDirty(null, data.limit)"
              type="button"
              variant="ghost"
              class="min-h-11 px-3 text-muted-foreground"
              :disabled="busy"
              @click="resetDraft(null, data.limit)"
            >
              还原
            </Button>
          </div>
        </div>
      </form>

      <div class="space-y-3">
        <div class="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
          <div class="flex flex-wrap items-center gap-1.5" role="group" aria-label="按配置状态筛选账号">
            <Button
              type="button"
              variant="outline"
              :aria-pressed="filterMode === 'all'"
              class="min-h-11 bg-card px-3 text-xs"
              @click="filterMode = 'all'; visibleCount = pageSize"
            >
              全部账号 ({{ data.items.length }})
            </Button>
            <Button
              type="button"
              variant="outline"
              :aria-pressed="filterMode === 'custom'"
              class="min-h-11 bg-card px-3 text-xs"
              @click="filterMode = 'custom'; visibleCount = pageSize"
            >
              单独设置 ({{ customCount }})
            </Button>
            <Button
              type="button"
              variant="outline"
              :aria-pressed="filterMode === 'default'"
              class="min-h-11 bg-card px-3 text-xs"
              @click="filterMode = 'default'; visibleCount = pageSize"
            >
              跟随全站 ({{ followDefaultCount }})
            </Button>
          </div>

          <div class="relative w-full sm:w-60">
            <Search class="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <input
              v-model="keyword"
              type="search"
              aria-label="查找练习账号"
              placeholder="按账号编号查找"
              class="h-11 w-full rounded-lg border border-input bg-card pr-10 pl-9 text-sm text-foreground placeholder:text-muted-foreground"
            />
            <button
              v-if="keyword"
              type="button"
              aria-label="清空账号查找"
              title="清空账号查找"
              class="absolute top-0 right-0 grid size-11 place-items-center text-muted-foreground hover:text-foreground"
              @click="keyword = ''"
            >
              <X class="size-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        <p
          v-if="!visibleItems.length"
          class="admin-surface rounded-xl border border-border bg-card py-12 text-center text-sm text-muted-foreground"
        >
          没有匹配的练习账号。
        </p>

        <ul v-else class="admin-surface divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
          <li v-for="item in visibleItems" :key="item.account" class="p-4 transition-colors hover:bg-secondary/40">
            <form
              class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"
              @submit.prevent="save(item.account)"
            >
              <div class="min-w-0 space-y-1">
                <div class="flex flex-wrap items-center gap-2">
                  <label :for="'limit-' + item.account" class="font-medium text-foreground tabular-nums">
                    练习账号 {{ item.account }}
                  </label>
                  <span class="rounded-sm bg-secondary px-1.5 py-0.5 text-xs text-secondary-foreground">
                    {{ roles[item.role] }}
                  </span>
                  <span
                    v-if="item.limit !== null"
                    class="rounded-sm border border-warn-border bg-warn-soft px-1.5 py-0.5 text-xs font-medium text-warn"
                  >
                    单独设置
                  </span>
                </div>
                <p :id="'limit-hint-' + item.account" class="text-xs text-muted-foreground tabular-nums">
                  {{ item.limit === null ? '跟随全站' : '单独上限' }} · 当前适用 {{ item.limit ?? data.limit }} 份
                </p>
                <p v-if="isInvalid(item.account)" :id="'limit-error-' + item.account" class="text-xs font-medium text-destructive">
                  请输入 1 至 2,147,483,647 之间的整数。
                </p>
              </div>

              <div class="flex flex-wrap items-center gap-2">
                <div class="inline-flex items-center gap-1.5">
                  <input
                    :id="'limit-' + item.account"
                    v-model="drafts[keyOf(item.account)]"
                    type="number"
                    name="limit"
                    min="1"
                    max="2147483647"
                    step="1"
                    inputmode="numeric"
                    required
                    :disabled="savingKey === keyOf(item.account)"
                    :aria-invalid="isInvalid(item.account) || undefined"
                    :aria-describedby="isInvalid(item.account) ? `limit-hint-${item.account} limit-error-${item.account}` : `limit-hint-${item.account}`"
                    class="h-11 w-28 rounded-lg border border-input bg-card px-3 text-sm font-medium text-foreground tabular-nums aria-invalid:border-destructive"
                  />
                  <span class="text-xs text-muted-foreground select-none">份</span>
                </div>
                <BusyButton
                  type="submit"
                  :variant="isDirty(item.account, item.limit ?? data.limit) ? 'default' : 'outline'"
                  :busy="savingKey === keyOf(item.account)"
                  pending="保存中…"
                  :disabled="busy || parseLimit(drafts[keyOf(item.account)]) === null"
                  :aria-describedby="'limit-hint-' + item.account"
                  class="min-w-18 px-4"
                >
                  保存
                </BusyButton>
                <Button
                  v-if="item.limit !== null"
                  type="button"
                  variant="ghost"
                  class="min-h-11 px-3 text-secondary-foreground"
                  :disabled="busy"
                  :aria-describedby="'limit-hint-' + item.account"
                  @click="save(item.account, true)"
                >
                  <RotateCcw class="size-3.5" aria-hidden="true" />
                  <span>恢复默认</span>
                </Button>
              </div>
            </form>
          </li>
        </ul>

        <div v-if="remainingCount > 0" class="flex justify-center pt-1">
          <Button type="button" variant="outline" class="min-h-11 bg-card px-5" @click="visibleCount += pageSize">
            显示更多（剩余 {{ remainingCount }} 个账号）
          </Button>
        </div>
      </div>
    </template>
  </section>
</template>
