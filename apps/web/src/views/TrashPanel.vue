<script setup lang="ts">
import { onBeforeUnmount, ref } from 'vue'
import { Trash2 } from 'lucide-vue-next'
import { Button } from '@/components/ui/button'
import { ApiRequestError } from '@/api/client'
import { trashApi } from '@/api/designs/trash'
import type { TrashEntry } from '@toprefs-customizer/contracts'

interface Target {
  id: string
  designName: string
  generation: number
  revision: number
  account?: number
}
const props = defineProps<{ owner: string; version?: number }>()
const emit = defineEmits<{ changed: []; denied: [] }>()
const admin = props.version !== undefined
const api = trashApi(props.owner, props.version)
const dialog = ref<HTMLDialogElement>()
const target = ref<Target>()
const entries = ref<TrashEntry[]>([])
const busy = ref(false)
const message = ref('')
const page = ref(1)
const more = ref(false)
const filter = ref('')
const pending = ref<{ item: Target; action: 'trash' | 'restore'; key: string }>()
let disposed = false
onBeforeUnmount(() => { disposed = true })

function denied(error: unknown) {
  if (error instanceof ApiRequestError && (error.status === 401 || error.status === 403)) {
    entries.value = []
    dialog.value?.close()
    emit('denied')
    return true
  }
  return false
}

async function load(number = 1) {
  if (busy.value) return
  busy.value = true
  message.value = ''
  entries.value = []
  try {
    const data = await api.list(number, filter.value)
    if (disposed) return
    if (data.pending) {
      const { key, action, ...item } = data.pending
      pending.value = { key, action, item: { ...item, designName: '' } }
      message.value = (action === 'trash' ? '删除' : '恢复') + '操作待核实，请先查询状态。'
    }
    entries.value = data.items
    more.value = data.more
    page.value = number
  } catch (error) {
    if (!disposed && !denied(error)) message.value = '读取失败，请刷新重试。'
  } finally { busy.value = false }
}
function open() {
  dialog.value?.showModal()
  if (!pending.value) {
    target.value = undefined
    void load()
  }
}
function confirmDelete(item: Target) {
  dialog.value?.showModal()
  if (pending.value || busy.value) return
  target.value = item
  message.value = ''
}
defineExpose({ confirmDelete })

async function submit(lookup: boolean) {
  const operation = pending.value
  if (!operation || busy.value) return
  const { item, action, key } = operation
  busy.value = true
  message.value = ''
  try {
    const result = lookup ? await api.lookup(key) : await api.change(item, action, key)
    if (disposed) return
    if (result.operationId !== key || !['full', 'expired', 'succeeded'].includes(result.status)) {
      message.value = '结果待核实，请先查询操作状态。'
      return
    }
    pending.value = undefined
    if (result.status === 'full') message.value = '归属账号份数已满，请腾出名额或提高上限后重试。'
    else if (result.status === 'expired') message.value = '已到期，无法恢复。'
    else {
      dialog.value?.close()
      entries.value = []
      emit('changed')
    }
  } catch (error) {
    if (disposed || denied(error)) return
    if (!lookup && error instanceof ApiRequestError && [400, 404, 409].includes(error.status ?? 0)) {
      pending.value = undefined
      message.value = '设计状态已变化，请刷新后再试。'
      emit('changed')
    } else message.value = '结果待核实。请查询状态，必要时用原操作号继续。'
  } finally { busy.value = false }
}
function change(item: Target, action: 'trash' | 'restore') {
  if (busy.value || pending.value) return
  pending.value = { item, action, key: crypto.randomUUID() }
  void submit(false)
}
</script>

<template>
  <Button variant="outline" class="shrink-0 bg-card" @click="open">
    <Trash2 class="size-4" aria-hidden="true" />{{ pending ? '核实操作' : '回收站' }}
  </Button>
  <Teleport to="body">
    <dialog ref="dialog" aria-labelledby="trash-heading" class="fixed inset-0 m-auto max-h-[85dvh] w-[min(34rem,92vw)] overflow-auto rounded-xl border bg-card p-5 text-card-foreground shadow-xl backdrop:bg-black/40">
      <div class="mb-4 flex items-center justify-between gap-3">
        <h2 id="trash-heading" class="text-lg font-semibold">{{ target ? '删除设计' : '回收站' }}</h2>
        <Button variant="ghost" @click="dialog?.close()">关闭</Button>
      </div>
      <p v-if="message" role="status" class="mb-3 text-sm text-destructive">{{ message }}</p>
      <div v-if="pending" class="flex flex-wrap gap-2">
        <p class="w-full break-words text-sm">{{ pending.action === 'trash' ? '删除' : '恢复' }} · {{ pending.item.designName || pending.item.id }} · 第 {{ pending.item.revision }} 版</p>
        <Button :disabled="busy" @click="submit(true)">查询状态</Button>
        <Button variant="outline" :disabled="busy" @click="submit(false)">按原操作号继续</Button>
      </div>
      <div v-else-if="target" class="space-y-4 text-sm">
        <p class="break-words">删除{{ admin ? '账号 ' + target.account + ' 的' : '' }}“{{ target.designName }}”？</p>
        <p>删除后 30 天内{{ admin ? '仅管理员可恢复，客户无法自行恢复。' : '可从回收站恢复。' }}</p>
        <div class="flex justify-end gap-2">
          <Button variant="outline" @click="dialog?.close()">取消</Button>
          <Button variant="destructive" @click="change(target, 'trash')">确认删除</Button>
        </div>
      </div>
      <template v-else>
        <form class="flex justify-end gap-2" @submit.prevent="load()">
          <input v-if="admin" v-model="filter" aria-label="归属账号" placeholder="按账号编号筛选" class="min-w-0 flex-1 rounded-md border px-3 text-sm" />
          <Button variant="outline" :disabled="busy" type="submit">刷新</Button>
        </form>
        <p v-if="busy || (!entries.length && !message)" class="py-8 text-center text-muted-foreground">{{ busy ? '正在读取…' : '回收站为空' }}</p>
        <article v-for="entry in entries" :key="entry.designId" class="space-y-2 border-b py-4 text-sm">
          <h3 class="break-words font-medium">{{ entry.designName || '未命名设计' }} · 第 {{ entry.revision }} 版</h3>
          <p>{{ admin ? '账号 ' + entry.account + ' · ' : '' }}{{ entry.source === 'admin' ? '后台删除' : '客户删除' }} · 已用 {{ entry.used }}/{{ entry.limit }} 份</p>
          <p class="text-muted-foreground">到期时间 {{ new Date(entry.expiresAt).toLocaleString('zh-CN') }}</p>
          <Button v-if="entry.canRestore" variant="outline" @click="change({ ...entry, id: entry.designId, designName: entry.designName || '未命名设计' }, 'restore')">恢复</Button>
          <span v-else>{{ entry.expired ? '已到期' : '仅管理员可恢复' }}</span>
        </article>
        <div v-if="more || page > 1" class="mt-3 flex justify-between">
          <Button :disabled="page === 1 || busy" variant="outline" @click="load(page - 1)">上一页</Button>
          <Button :disabled="!more || busy" variant="outline" @click="load(page + 1)">下一页</Button>
        </div>
      </template>
    </dialog>
  </Teleport>
</template>
