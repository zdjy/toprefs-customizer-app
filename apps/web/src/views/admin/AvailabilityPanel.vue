<script setup lang="ts">
import { onMounted, ref } from 'vue'
import type { PublishedProduct, AvailabilityRequest } from '@toprefs-customizer/contracts'
import type { Operator } from '@/api/admin'
import { currentProduct, pendingAvailability, publishedProducts, submitAvailability } from '@/api/admin/availability'
import { ApiRequestError } from '@/api/client'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/feedback'

const props = defineProps<{ user: Operator }>()
const emit = defineEmits<{ denied: [] }>()
const confirm = ref<InstanceType<typeof ConfirmDialog>>()
const items = ref<PublishedProduct[]>([])
const busy = ref(false)
const message = ref('')
const pending = ref<{ product: PublishedProduct; input: AvailabilityRequest }>()
const retry = ref(false)
let storageKey = ''

function forget() {
  sessionStorage.removeItem(storageKey)
  pending.value = undefined
}

function denied(error: unknown) {
  if (error instanceof ApiRequestError && (error.status === 401 || error.status === 403)) {
    items.value = []
    pending.value = undefined
    emit('denied')
    return true
  }
  return false
}
async function refresh() {
  busy.value = true
  try {
    items.value = await publishedProducts(props.user)
    message.value = ''
    const raw = sessionStorage.getItem(storageKey)
    if (raw) {
      const { id, input } = pendingAvailability(raw)
      const product = items.value.find(item => item.id === id)
      if (!product) throw Error('待核实的商品不可用')
      pending.value = { product, input }
      await execute(true)
    }
  } catch (error) {
    items.value = []
    if (!denied(error)) message.value = '无法获取已发布商品，请刷新。'
  } finally { busy.value = false }
}
async function begin(item: PublishedProduct) {
  if (busy.value || pending.value) return
  busy.value = true
  try {
    const row = await currentProduct(props.user, item.id)
    if (row.availabilityRevision !== item.availabilityRevision || row.version !== item.version) {
      await refresh()
      message.value = '商品状态有变化，请核对后重新操作。'
      return
    }
    const action = row.listed ? '下架' : '重新上架'
    const detail = row.listed ? '客户将无法新建或保存。已有设计仅可查看和导出已保存版本。'
      : '新设计将采用当前发布版本，旧设计按各自原模板恢复编辑。'
    if (!await confirm.value?.ask({ title: action + '「' + row.name + '」？', detail, accept: '确认' + action })) return
    const input: AvailabilityRequest = { expectedVersion: row.version, expectedAvailabilityRevision: row.availabilityRevision,
      listed: !row.listed, confirmed: true, operationId: crypto.randomUUID() }
    sessionStorage.setItem(storageKey, JSON.stringify({ id: row.id, input }))
    pending.value = { product: row, input }
    await execute(false)
  } catch (error) {
    if (!denied(error)) message.value = '无法核对商品，请刷新。'
  } finally { busy.value = false }
}
async function execute(lookup: boolean) {
  if (!pending.value) return
  const { product, input } = pending.value
  busy.value = true
  retry.value = false
  try {
    if (!await submitAvailability(props.user, product.id, input, lookup)) {
      retry.value = true
      message.value = product.name + ' · 已核实原操作尚未提交。'
      return
    }
    forget()
    await refresh()
    if (!message.value) message.value = product.name + (input.listed ? ' · 上架操作已完成' : ' · 下架操作已完成')
  } catch (error) {
    if (denied(error)) return
    if (!lookup && error instanceof ApiRequestError && error.status && (error.status < 500 || error.reason === 'product_image_missing')) {
      forget()
      await refresh()
      message.value = error.reason === 'product_image_missing' ? '商品底图缺失或损坏，请恢复原图后重新上架。' : '商品状态或模板已变化，请核对版本、规格和底图后重新确认。'
    } else message.value = product.name + ' · 操作结果待核实'
  } finally { busy.value = false }
}
onMounted(async () => {
  const bytes = new TextEncoder().encode(props.user.owner)
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  storageKey = 'availability:' + Array.from(hash).join('-')
  await refresh()
})
</script>

<template>
  <section aria-label="已发布商品" class="space-y-3 border-t pt-4">
    <ConfirmDialog ref="confirm" />
    <div class="flex flex-wrap items-center justify-between gap-2">
      <h3 class="font-semibold">已发布商品</h3>
      <Button v-if="pending" variant="outline" :disabled="busy" @click="execute(!retry)">{{ retry ? '原号重试' : '核实结果' }}</Button>
      <Button v-else variant="outline" :disabled="busy" @click="refresh">刷新列表</Button>
    </div>
    <p v-if="message" role="status" class="text-sm">{{ message }}</p>
    <p v-if="!items.length && !busy && !message" class="text-sm text-muted-foreground">暂无已发布的练习商品</p>
    <div v-for="item in items" :key="item.id" role="group" :aria-label="item.name" class="flex items-center justify-between gap-3 rounded-lg border p-3">
      <div class="min-w-0 space-y-1 break-all">
        <p class="font-medium">{{ item.name }} · {{ item.listed ? '已上架' : '已下架' }}</p>
        <p class="text-xs text-muted-foreground">商品 {{ item.productId }} · 版本 {{ item.version }}</p>
      </div>
      <Button class="min-h-11 shrink-0" variant="outline" :disabled="busy || !!pending" @click="begin(item)">{{ item.listed ? '下架' : '重新上架' }}</Button>
    </div>
  </section>
</template>
