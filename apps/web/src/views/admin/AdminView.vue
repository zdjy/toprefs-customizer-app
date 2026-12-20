<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useEventListener, useIntervalFn } from '@vueuse/core'
import { useRoute } from 'vue-router'
import {
  AlertCircle,
  FileStack,
  PackageOpen,
  Layers,
  History,
  LockKeyhole,
  ShieldCheck,
  SlidersHorizontal,
  UserCheck,
  Users,
} from 'lucide-vue-next'
import { readAccess } from '@/api/admin'
import { ApiRequestError } from '@/api/client'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { BusyButton, LoadingBlock } from '@/components/ui/feedback'
import { useSessionStore } from '@/stores/session'
import AdministratorsPanel from './AdministratorsPanel.vue'
import PolicyPanel from './PolicyPanel.vue'
import DraftPanel from './DraftPanel.vue'
import Designs from './Designs.vue'
import LimitsPanel from './LimitsPanel.vue'
import Records from './Records.vue'

const route = useRoute()
const session = useSessionStore()
const owner = computed(() => (session.state?.status === 'authenticated' ? session.state.id : ''))
const access = ref<Awaited<ReturnType<typeof readAccess>>>()
const checking = ref(false)
const verifyWarning = ref('')
let epoch = 0

function clear() {
  epoch++
  access.value = undefined
  checking.value = false
  verifyWarning.value = ''
}

async function verify() {
  if (!owner.value || checking.value) return
  const token = ++epoch
  checking.value = true
  try {
    const result = await readAccess(owner.value)
    if (token === epoch) {
      access.value = result
      verifyWarning.value = ''
    }
  } catch (cause) {
    if (token !== epoch) return
    const denied = cause instanceof ApiRequestError && [401, 403, 404].includes(cause.status ?? 0)
    if (denied || !access.value) clear()
    else verifyWarning.value = '权限复核暂时中断，当前页面已保留，请检查网络后重新核对。'
  } finally {
    if (token === epoch) checking.value = false
  }
}

watch(owner, () => {
  clear()
  void verify()
}, { immediate: true })
useEventListener(window, 'focus', () => { void verify() })
useIntervalFn(() => { if (access.value && !document.hidden) void verify() }, 10000)

const pages = computed(() => [
  { id: 'designs', label: '客户设计', icon: FileStack, view: Designs },
  { id: 'products', label: '商品草稿', icon: PackageOpen, view: DraftPanel },
  { id: 'editing-policies', label: '编辑上限', icon: Layers, view: PolicyPanel },
  { id: 'limits', label: '保存份数', icon: SlidersHorizontal, view: LimitsPanel },
  ...(access.value?.role === 'owner'
    ? [{ id: 'administrators', label: '管理员', icon: Users, view: AdministratorsPanel }]
    : []),
  { id: 'operation-records', label: '操作记录', icon: History, view: Records },
])

const page = computed(() => pages.value.find(item => item.id === route.params.section))
const operator = computed(() => (access.value ? { owner: owner.value, version: access.value.version } : undefined))
</script>

<template>
  <div v-if="access && operator" class="pb-12">
    <header class="admin-band">
      <div class="mx-auto w-full max-w-7xl px-4 pt-6 xl:px-6">
        <div class="flex flex-wrap items-start justify-between gap-4 pb-5">
          <div class="space-y-1">
            <h1 class="text-2xl font-bold tracking-tight text-foreground">管理后台</h1>
            <p class="text-sm text-muted-foreground">管理商品草稿、客户设计、保存份数与授权。</p>
          </div>
          <div class="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-card px-3 py-2 text-xs text-secondary-foreground">
            <span class="inline-flex items-center gap-1.5 font-semibold text-foreground">
              <ShieldCheck v-if="access.role === 'owner'" class="size-3.5 text-primary" aria-hidden="true" />
              <UserCheck v-else class="size-3.5 text-foreground" aria-hidden="true" />
              {{ access.role === 'owner' ? '负责人' : '管理员' }}
            </span>
            <span class="text-border-strong" aria-hidden="true">|</span>
            <span class="tabular-nums">账号 {{ access.account }}</span>
            <span class="rounded-sm bg-secondary px-1.5 py-0.5 text-muted-foreground">本机练习</span>
          </div>
        </div>

        <nav aria-label="后台管理" class="admin-tabs -mb-px flex items-center gap-1 overflow-x-auto">
          <RouterLink
            v-for="item in pages"
            :key="item.id"
            :to="'/admin/' + item.id"
            class="inline-flex min-h-11 shrink-0 items-center gap-2 border-b-2 border-transparent px-3.5 text-sm font-medium text-muted-foreground transition-colors hover:border-border-strong hover:text-foreground"
            active-class="border-primary! text-primary! font-semibold"
          >
            <component :is="item.icon" class="size-4 shrink-0" aria-hidden="true" />
            <span>{{ item.label }}</span>
          </RouterLink>
        </nav>
      </div>
    </header>

    <div class="mx-auto w-full max-w-7xl space-y-5 px-4 pt-6 xl:px-6">
      <Alert v-if="verifyWarning" class="border-warn-border bg-warn-soft text-warn">
        <AlertCircle aria-hidden="true" />
        <AlertTitle>权限连接提醒</AlertTitle>
        <AlertDescription class="flex flex-wrap items-center justify-between gap-3 text-warn">
          <span>{{ verifyWarning }}</span>
          <BusyButton variant="outline" :busy="checking" pending="核对中…" class="min-w-24 bg-card text-foreground" @click="verify">
            重新核对
          </BusyButton>
        </AlertDescription>
      </Alert>

      <component
        :is="page.view"
        v-if="page"
        :key="[owner, access.version, page.id].join(':')"
        :user="operator"
        @denied="clear"
      />

      <Alert v-else variant="destructive" class="max-w-xl border-primary-border bg-primary-soft">
        <AlertCircle aria-hidden="true" />
        <AlertTitle>无权访问此模块</AlertTitle>
        <AlertDescription class="space-y-3">
          <p>仅负责人可以管理授权。</p>
          <Button variant="outline" as-child class="bg-card text-foreground">
            <RouterLink to="/admin/designs">返回客户设计</RouterLink>
          </Button>
        </AlertDescription>
      </Alert>
    </div>
  </div>

  <div v-else class="mx-auto flex w-full max-w-lg flex-col px-4 py-16 xl:px-6">
    <section class="admin-surface space-y-5 rounded-xl border border-border bg-card p-6 text-center sm:p-8">
      <div class="mx-auto grid size-12 place-items-center rounded-xl bg-secondary text-foreground">
        <LockKeyhole class="size-5" aria-hidden="true" />
      </div>
      <div class="space-y-2">
        <h1 class="text-2xl font-bold tracking-tight text-foreground">管理后台</h1>
        <p role="status" class="text-sm leading-relaxed text-muted-foreground">
          {{ checking ? '正在核对权限…' : '请使用已获授权的练习账号登录，或重新核对权限。' }}
        </p>
      </div>
      <LoadingBlock :busy="checking" :rows="2" />
      <div class="flex flex-wrap items-center justify-center gap-3 pt-1">
        <BusyButton v-if="owner" :busy="checking" pending="核对中…" class="min-w-28" @click="verify">
          重新核对
        </BusyButton>
        <Button v-else as-child class="min-w-28">
          <RouterLink to="/login">登录</RouterLink>
        </Button>
        <Button variant="outline" as-child class="min-w-28">
          <RouterLink to="/products">返回商品页</RouterLink>
        </Button>
      </div>
    </section>
  </div>
</template>
