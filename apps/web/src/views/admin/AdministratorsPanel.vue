<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import type { AdminAccount, AdminChange } from '@toprefs-customizer/contracts'
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  User,
  UserCheck,
  X,
} from 'lucide-vue-next'
import { accountList, changeAccess, operation, type Operator } from '@/api/admin'
import { ApiRequestError } from '@/api/client'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { BusyButton, ConfirmDialog, LoadingBlock } from '@/components/ui/feedback'

const props = defineProps<{ user: Operator }>()
const emit = defineEmits<{ denied: [] }>()

type UnresolvedState = {
  input: AdminChange
  confirmedPending: boolean
}

const confirmDialog = ref<InstanceType<typeof ConfirmDialog>>()
const data = ref<Awaited<ReturnType<typeof accountList>>>()
const loaded = ref(false)
const busy = ref(false)
const pendingAccount = ref<number>()
const verifying = ref(false)
const error = ref('')
const statusMessage = ref('')
const unresolved = ref<UnresolvedState>()
const keyword = ref('')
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

const filteredItems = computed(() => {
  const query = keyword.value.trim()
  return (data.value?.items ?? []).filter(item => {
    if (!query) return true
    return String(item.account).includes(query) || roles[item.role].includes(query)
  })
})

const adminCount = computed(() =>
  (data.value?.items ?? []).filter(item => item.role === 'owner' || item.role === 'administrator').length,
)

function actionText(action: AdminChange['action']) {
  return action === 'grant' ? '授予管理权限' : '撤销管理权限'
}

function reconcileUnresolved(items: AdminAccount[], clearIfAbsent = false) {
  const current = unresolved.value
  if (!current) {
    const serverPending = items.find(entry => entry.pending)?.pending
    if (serverPending) unresolved.value = { input: serverPending, confirmedPending: true }
    return
  }
  const target = items.find(entry => entry.account === current.input.account)
  if (target?.pending) {
    unresolved.value = { input: target.pending, confirmedPending: true }
    return
  }
  const expectedRole = current.input.action === 'grant' ? 'administrator' : 'customer'
  if (clearIfAbsent || (target && target.role === expectedRole && target.version > current.input.expectedVersion)) {
    unresolved.value = undefined
  }
}

async function refreshAccounts(snapshot: Operator, token: number, softFailure = false, clearIfAbsent = false) {
  try {
    const result = await accountList(snapshot)
    if (token !== requestToken || !sameOperator(snapshot)) return
    data.value = result
    loaded.value = true
    reconcileUnresolved(result.items, clearIfAbsent)
  } catch (cause) {
    if (token !== requestToken || !sameOperator(snapshot)) return
    if (cause instanceof ApiRequestError && [401, 403].includes(cause.status ?? 0)) emit('denied')
    else if (!softFailure) error.value = '未能读取管理员列表，请刷新重试。'
    else error.value = '列表刷新失败，请点击刷新核对最新状态。'
  }
}

async function load() {
  if (busy.value) return
  const token = ++requestToken
  const snapshot = { ...props.user }
  busy.value = true
  error.value = ''
  try {
    await refreshAccounts(snapshot, token)
  } finally {
    if (token === requestToken && sameOperator(snapshot)) busy.value = false
  }
}

async function change(item: AdminAccount) {
  if (busy.value) return
  const input: AdminChange = item.pending ?? {
    account: item.account,
    operationId: crypto.randomUUID(),
    expectedVersion: item.version,
    action: item.role === 'customer' ? 'grant' : 'revoke',
  }
  const isGrant = input.action === 'grant'
  const confirmed = await confirmDialog.value?.ask({
    title: isGrant ? '授予管理员权限' : '撤销管理员权限',
    detail: isGrant
      ? `确认授予练习账号 ${item.account} 的后台管理权限？授予后可只读查阅客户设计、导出制版资料及调整保存份数。`
      : `确认撤销练习账号 ${item.account} 的后台管理权限？撤销后该账号将立即无法访问后台，本人作品不受影响。`,
    accept: isGrant ? '确认授予' : '确认撤销',
  })
  if (!confirmed || !alive) return
  const token = ++requestToken
  const snapshot = { ...props.user }
  busy.value = true
  pendingAccount.value = item.account
  error.value = ''
  statusMessage.value = ''
  unresolved.value = { input, confirmedPending: Boolean(item.pending) }
  try {
    const result = await changeAccess(snapshot, input)
    if (token !== requestToken || !sameOperator(snapshot)) return
    if (result.status === 'succeeded') {
      unresolved.value = undefined
      statusMessage.value = '权限已更新。'
    } else {
      unresolved.value = { input, confirmedPending: true }
      statusMessage.value = '结果待核实，已暂停该账号的后台访问。'
    }
    await refreshAccounts(snapshot, token, true)
  } catch (cause) {
    if (token !== requestToken || !sameOperator(snapshot)) return
    if (cause instanceof ApiRequestError && [401, 403].includes(cause.status ?? 0)) emit('denied')
    else if (cause instanceof ApiRequestError && [400, 404, 409].includes(cause.status ?? 0)) {
      unresolved.value = undefined
      error.value = '操作未能生效，已保留当前列表，请刷新后核对最新授权状态。'
      await refreshAccounts(snapshot, token, true)
    } else {
      error.value = '提交结果未知，请点击“核实原操作”按原操作号确认是否生效。'
    }
  } finally {
    if (token === requestToken && sameOperator(snapshot)) {
      busy.value = false
      pendingAccount.value = undefined
    }
  }
}

async function verifyPending() {
  const current = unresolved.value
  if (!current || busy.value) return
  const token = ++requestToken
  const snapshot = { ...props.user }
  busy.value = true
  verifying.value = true
  error.value = ''
  statusMessage.value = ''
  try {
    const result = await operation(snapshot, current.input.operationId)
    if (token !== requestToken || !sameOperator(snapshot)) return
    if (result.status === 'succeeded') {
      unresolved.value = undefined
      statusMessage.value = '权限已更新。'
    } else {
      unresolved.value = { input: current.input, confirmedPending: true }
      statusMessage.value = '仍待核实，请按原操作继续。'
    }
    await refreshAccounts(snapshot, token, true)
  } catch (cause) {
    if (token !== requestToken || !sameOperator(snapshot)) return
    if (cause instanceof ApiRequestError && [401, 403].includes(cause.status ?? 0)) emit('denied')
    else if (cause instanceof ApiRequestError && [400, 404, 409].includes(cause.status ?? 0)) {
      error.value = '原操作未生效或已结束，请核对当前权限状态。'
      await refreshAccounts(snapshot, token, true, true)
    } else {
      error.value = '暂时无法核实原操作结果，请保留当前状态并重试。'
    }
  } finally {
    if (token === requestToken && sameOperator(snapshot)) {
      busy.value = false
      verifying.value = false
    }
  }
}

onMounted(() => { void load() })
</script>

<template>
  <section class="mx-auto max-w-5xl space-y-5">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div class="space-y-0.5">
        <div class="flex flex-wrap items-baseline gap-2.5">
          <h2 class="text-lg font-semibold text-foreground">管理员授权</h2>
          <span v-if="data" class="text-sm text-muted-foreground tabular-nums">
            共 {{ data.items.length }} 个练习账号 · {{ adminCount }} 位具管理权限
          </span>
        </div>
        <p class="text-sm text-muted-foreground">
          仅负责人可授予或撤销后台权限。撤销权限会立即生效，不影响该账号的个人作品。
        </p>
      </div>
      <BusyButton variant="outline" :busy="busy && !pendingAccount && !verifying" pending="刷新中…" class="min-w-22 bg-card" @click="load()">
        <RefreshCw class="size-4" aria-hidden="true" />
        <span>刷新</span>
      </BusyButton>
    </div>

    <Alert v-if="error" variant="destructive" class="border-primary-border bg-primary-soft">
      <AlertCircle aria-hidden="true" />
      <AlertTitle>操作未完成</AlertTitle>
      <AlertDescription class="flex flex-wrap items-center justify-between gap-3">
        <span>{{ error }}</span>
        <Button type="button" variant="outline" class="min-h-11 bg-card text-foreground" :disabled="busy" @click="load()">
          刷新核对
        </Button>
      </AlertDescription>
    </Alert>

    <div
      v-if="unresolved"
      role="status"
      class="flex flex-col gap-3 rounded-xl border border-warn-border bg-warn-soft p-4 text-warn sm:flex-row sm:items-center sm:justify-between"
    >
      <div class="flex items-start gap-2.5">
        <AlertTriangle class="mt-0.5 size-4 shrink-0" aria-hidden="true" />
        <div class="space-y-1 text-sm">
          <p class="font-semibold">
            练习账号 {{ unresolved.input.account }} 的「{{ actionText(unresolved.input.action) }}」{{ unresolved.confirmedPending ? '结果待核实' : '提交结果未知' }}
          </p>
          <p class="text-xs leading-relaxed">
            {{ unresolved.confirmedPending ? '已暂停该账号的后台访问；完成核实前暂停其他权限变更。' : '尚未收到服务端明确回执，请按原操作号核实是否已生效；核实前暂停其他变更。' }}操作号：
            <span class="font-mono break-all">{{ unresolved.input.operationId }}</span>
          </p>
        </div>
      </div>
      <BusyButton :busy="verifying" pending="核实中…" class="shrink-0" @click="verifyPending">
        核实原操作
      </BusyButton>
    </div>

    <div
      v-else-if="statusMessage"
      role="status"
      class="flex items-center gap-2 rounded-lg border border-ok-border bg-ok-soft px-3.5 py-2.5 text-sm font-medium text-ok"
    >
      <CheckCircle2 class="size-4 shrink-0" aria-hidden="true" />
      <span>{{ statusMessage }}</span>
    </div>

    <LoadingBlock :busy="busy && !loaded" label="正在读取管理员授权列表" :rows="3">
      <div class="admin-surface divide-y divide-border rounded-xl border border-border bg-card">
        <div v-for="row in 3" :key="row" class="flex items-center justify-between gap-4 p-4">
          <div class="space-y-2">
            <span class="block h-4 w-32 rounded-sm bg-muted" />
            <span class="block h-3.5 w-20 rounded-sm bg-muted" />
          </div>
          <span class="h-11 w-24 rounded-lg bg-muted" />
        </div>
      </div>
    </LoadingBlock>

    <template v-if="data">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div class="relative w-full sm:w-64">
          <Search class="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <input
            v-model="keyword"
            type="search"
            aria-label="查找练习账号"
            placeholder="按账号编号或角色查找"
            class="h-11 w-full rounded-lg border border-input bg-card pr-10 pl-9 text-sm text-foreground placeholder:text-muted-foreground"
          />
          <button
            v-if="keyword"
            type="button"
            aria-label="清空查找条件"
            title="清空查找条件"
            class="absolute top-0 right-0 grid size-11 place-items-center text-muted-foreground hover:text-foreground"
            @click="keyword = ''"
          >
            <X class="size-4" aria-hidden="true" />
          </button>
        </div>
        <p v-if="unresolved" class="text-xs text-warn">有待核实操作，完成核实后可继续其他变更。</p>
      </div>

      <p
        v-if="!filteredItems.length"
        class="admin-surface rounded-xl border border-border bg-card py-12 text-center text-sm text-muted-foreground"
      >
        没有匹配的练习账号。
      </p>

      <ul v-else class="admin-surface divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
        <li
          v-for="item in filteredItems"
          :key="item.account"
          class="flex flex-wrap items-center justify-between gap-3 p-4 transition-colors hover:bg-secondary/40"
        >
          <div class="min-w-0 space-y-1.5">
            <div class="flex flex-wrap items-center gap-2">
              <p class="font-medium text-foreground tabular-nums">练习账号 {{ item.account }}</p>
              <span
                v-if="item.role === 'owner'"
                class="inline-flex items-center gap-1 rounded-sm border border-ok-border bg-ok-soft px-2 py-0.5 text-xs font-medium text-ok"
              >
                <ShieldCheck class="size-3.5 shrink-0" aria-hidden="true" />
                {{ roles[item.role] }}
              </span>
              <span
                v-else-if="item.role === 'administrator'"
                class="inline-flex items-center gap-1 rounded-sm border border-border-strong bg-secondary px-2 py-0.5 text-xs font-medium text-foreground"
              >
                <UserCheck class="size-3.5 shrink-0" aria-hidden="true" />
                {{ roles[item.role] }}
              </span>
              <span
                v-else-if="item.role === 'pending'"
                class="inline-flex items-center gap-1 rounded-sm border border-warn-border bg-warn-soft px-2 py-0.5 text-xs font-medium text-warn"
              >
                <AlertTriangle class="size-3.5 shrink-0" aria-hidden="true" />
                {{ roles[item.role] }}
              </span>
              <span
                v-else
                class="inline-flex items-center gap-1 rounded-sm bg-secondary px-2 py-0.5 text-xs text-muted-foreground"
              >
                <User class="size-3.5 shrink-0" aria-hidden="true" />
                {{ roles[item.role] }}
              </span>
            </div>
            <p class="text-xs text-muted-foreground">
              <template v-if="item.role === 'owner'">最高授权角色，当前页面不可撤销。</template>
              <template v-else-if="item.pending">该账号存在未决权限变更，需按原操作继续完成核实。</template>
              <template v-else-if="item.role === 'administrator'">可只读查阅客户设计、下载制版资料及调整保存份数。</template>
              <template v-else>仅可访问本人作品，不具备管理后台访问权限。</template>
            </p>
          </div>

          <div v-if="item.role !== 'owner'" class="flex items-center gap-2">
            <BusyButton
              v-if="item.pending"
              variant="outline"
              :busy="pendingAccount === item.account"
              pending="处理中…"
              :disabled="busy || !!unresolved"
              class="min-w-28 border-warn-border bg-warn-soft text-warn hover:bg-warn-soft/80"
              @click="change(item)"
            >
              继续原操作
            </BusyButton>
            <BusyButton
              v-else-if="item.role === 'administrator'"
              variant="outline"
              :busy="pendingAccount === item.account"
              pending="撤销中…"
              :disabled="busy || !!unresolved"
              class="min-w-24 border-primary-border bg-primary-soft text-destructive hover:bg-primary hover:text-primary-foreground"
              @click="change(item)"
            >
              <ShieldAlert class="size-4" aria-hidden="true" />
              <span>撤销权限</span>
            </BusyButton>
            <BusyButton
              v-else
              variant="outline"
              :busy="pendingAccount === item.account"
              pending="授予中…"
              :disabled="busy || !!unresolved"
              class="min-w-24 bg-card"
              @click="change(item)"
            >
              授予权限
            </BusyButton>
          </div>
        </li>
      </ul>
    </template>

    <ConfirmDialog ref="confirmDialog" />
  </section>
</template>
