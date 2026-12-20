<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import type { DraftDetail, PublicationCheck, PublicationReceipt, PublicationRequest } from '@toprefs-customizer/contracts'
import { readAccess, type Operator } from '@/api/admin'
import { checkFile, checkStatus, lookup, pendingRequest, publish, startCheck } from '@/api/admin/publication'
import { ApiRequestError } from '@/api/client'
import { BusyButton } from '@/components/ui/feedback'
import { Button } from '@/components/ui/button'

const props = defineProps<{ user: Operator; draft: DraftDetail; disabled: boolean }>()
const emit = defineEmits<{ denied: []; published: [version: string, source: number] }>()
const labels = { passed: '通过', checking: '生成中', failed: '失败', expired: '失效' }
const check = ref<PublicationCheck>()
const previews = ref<Record<string, string>>({})
const busy = ref(false)
const reviewed = ref(false)
const error = ref('')
const receipt = ref<PublicationReceipt>()
const pending = ref<PublicationRequest>()
const uncommitted = ref(false)
let alive = true
let storageKey = ''
function clearCheck() {
  for (const url of Object.values(previews.value)) URL.revokeObjectURL(url)
  previews.value = {}
  check.value = undefined
  reviewed.value = false
}
onBeforeUnmount(() => { alive = false; clearCheck() })

async function run(action: () => Promise<void>) {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try { await action() } catch (cause) {
    if (!alive) return
    if (cause instanceof ApiRequestError && ['unauthorized', 'forbidden'].includes(cause.code)) {
      clearCheck()
      return emit('denied')
    }
    if (pending.value && !uncommitted.value) error.value = '发布结果待核实，请先查询原操作。'
    else if (cause instanceof ApiRequestError && cause.code === 'invalid_request') {
      error.value = [cause.reason, cause.message].filter(Boolean).join(' · ')
    } else if (cause instanceof ApiRequestError && cause.code === 'conflict') {
      error.value = '版本已变化，请打开最新修订后重新检查。'
    } else error.value = '未能完成操作，请检查连接和浏览器存储后重试。'
  } finally { busy.value = false }
}
async function authorized() {
  if (!alive) return false
  const access = await readAccess(props.user.owner)
  if (!alive) return false
  if (access.version === props.user.version) return true
  emit('denied')
  return false
}
async function show(data: PublicationCheck) {
  if (!await authorized()) return
  clearCheck()
  check.value = data
  if (data.status !== 'ready') return
  for (const file of data.files) {
    if (file.key === 'production') continue
    const blob = await checkFile(props.user, props.draft.id, data, file.key, false)
    if (!await authorized()) return
    previews.value[file.key] = URL.createObjectURL(blob)
  }
}
function forget() {
  sessionStorage.removeItem(storageKey)
  pending.value = undefined
  uncommitted.value = false
}
async function complete(data: PublicationReceipt) {
  if (!await authorized()) return
  const previous = pending.value?.expectedVersion
  forget()
  clearCheck()
  receipt.value = data
  if (props.draft.publishedVersion === previous) {
    emit('published', data.version, data.revision)
  }
}
async function verify() {
  const input = pending.value
  if (!input) return
  clearCheck()
  const data = await lookup(props.user, input)
  if (data) return complete(data)
  if (!await authorized()) return
  try {
    const status = await checkStatus(props.user, props.draft.id, input.checkId)
    await show(status)
  } finally { uncommitted.value = true }
}
onMounted(() => run(async () => {
  const bytes = new TextEncoder().encode(props.user.owner)
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  storageKey = ['publication', Array.from(hash).join('-'), props.draft.id].join(':')
  const raw = sessionStorage.getItem(storageKey)
  if (raw) {
    pending.value = pendingRequest(raw)
    await verify()
  }
}))
function inspect() {
  void run(async () => {
    if (pending.value && !uncommitted.value) return
    forget()
    clearCheck()
    receipt.value = undefined
    await show(await startCheck(props.user, props.draft))
  })
}
function release() {
  const data = check.value
  if (!reviewed.value || data?.status !== 'ready' || (pending.value && !uncommitted.value)) return
  void run(async () => {
    const input = pending.value ?? { operationId: crypto.randomUUID(), checkId: data.checkId,
      revision: data.revision, digest: data.digest, expectedVersion: data.expectedVersion,
      confirmed: true, listOnFirstPublish: data.expectedVersion === null }
    sessionStorage.setItem(storageKey, JSON.stringify(input))
    pending.value = input
    clearCheck()
    uncommitted.value = false
    try {
      await complete(await publish(props.user, props.draft.id, input))
    } catch (cause) {
      if (alive && cause instanceof ApiRequestError && [400, 404, 409].includes(cause.status ?? 0)) {
        forget()
      }
      throw cause
    }
  })
}
function download(file: PublicationCheck['files'][number]) {
  const data = check.value
  if (!data) return
  const confirmRisk = file.key === 'production' && data.risks.length > 0
  if (confirmRisk && !window.confirm('样例含低清图片，练习，禁止投产。确认下载本次制版包？')) return
  void run(async () => {
    const blob = await checkFile(props.user, props.draft.id, data, file.key, confirmRisk)
    if (!await authorized()) return
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = file.name
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  })
}
</script>

<template>
  <section aria-label="发布检查" class="min-w-0 space-y-4 border-t border-border pt-5 text-sm">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <h3 class="font-semibold">发布检查 · 修订 {{ draft.revision }}</h3>
      <BusyButton v-if="!pending || uncommitted" variant="outline" :busy="busy" :disabled="disabled" pending="处理中…" @click="inspect">{{ check || pending ? '重新检查' : '开始发布检查' }}</BusyButton>
    </div>
    <p v-if="error" role="alert" class="text-warn">{{ error }}</p>
    <p v-if="pending" class="break-all">操作号 {{ pending.operationId }} · {{ uncommitted ? '确认未提交，可原号重试或重新检查' : '待核实' }}</p>
    <Button v-if="pending && !uncommitted" variant="outline" :disabled="busy || disabled" @click="run(verify)">核实发布结果</Button>
    <div v-if="check" class="space-y-3 break-all">
      <p>客户商品编号 {{ check.productId }} · {{ new Date(check.checkedAt).toLocaleString() }}</p>
      <p class="text-muted-foreground">检查编号 {{ check.checkId }}<br />草稿摘要 {{ check.digest }}</p>
      <ul class="flex flex-wrap gap-2">
        <li v-for="item in check.variants" :key="item.id" class="rounded-md bg-muted px-3 py-2">{{ item.label }} · {{ item.id }}</li>
      </ul>
      <ul class="flex flex-wrap gap-x-4 gap-y-1">
        <li v-for="item in check.items" :key="item.label">{{ item.label }}{{ labels[item.status] }}</li>
      </ul>
      <p v-if="check.reason" role="alert" class="text-warn">{{ check.reason }}</p>
      <Button variant="outline" :disabled="busy || disabled" @click="run(async () => show(await checkStatus(user, draft.id, check!.checkId)))">刷新检查状态</Button>
      <p v-if="check.files.length" class="text-warn">练习，禁止投产</p>
      <p v-for="risk in check.risks" :key="[risk.face, risk.region, risk.layer].join()" class="text-warn">{{ risk.face }} · {{ risk.region }} · 图层 {{ risk.layer }} 低清 {{ Math.floor(risk.ppi) }} PPI</p>
      <ul class="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        <li v-for="file in check.files" :key="file.key" class="min-w-0 space-y-2 rounded-lg border border-border p-3">
          <img v-if="previews[file.key]" :src="previews[file.key]" :alt="file.name" class="h-44 w-full object-contain" />
          <p>{{ file.name }}</p>
          <p class="font-mono text-xs text-muted-foreground">SHA-256 {{ file.digest }}</p>
          <Button variant="outline" size="sm" :disabled="busy || disabled" @click="download(file)">下载</Button>
        </li>
      </ul>
      <template v-if="check.status === 'ready' && (!pending || uncommitted)">
        <p>{{ check.expectedVersion === null ? '首次发布将对本机客户可见' : check.listed ? '发布后保持本机上架' : '发布后继续下架' }}</p>
        <p v-if="check.expectedVersion" class="text-muted-foreground">新版本用于新设计，旧设计继续使用原版本。</p>
        <label class="flex min-h-11 items-center gap-2"><input v-model="reviewed" type="checkbox" :disabled="busy || disabled || Object.keys(previews).length !== check.files.length - 1" />已核对各面样例和文件清单</label>
        <BusyButton :disabled="disabled || !reviewed" :busy="busy" pending="发布中…" @click="release">{{ uncommitted ? '原号重试发布' : check.expectedVersion === null ? '发布并在本机上架' : '发布新版本' }}</BusyButton>
      </template>
    </div>
    <p v-if="receipt" role="status" class="break-all text-success">修订 {{ receipt.revision }} 已发布版本 {{ receipt.version }} · {{ receipt.listed ? '本机已上架' : '本机未上架' }}</p>
  </section>
</template>
