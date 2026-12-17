<script setup lang="ts">
import { BusyButton, useNotice } from '@/components/ui/feedback'
import { ref, watch, onBeforeUnmount } from 'vue'
import type { ControlReceipt } from '@toprefs-customizer/contracts'
import { Button } from '@/components/ui/button'
import { lookupCheck, submitCheck } from '@/api/operations'

const messages = {
  pending: '进行中，请稍后核实。',
  succeeded: '操作成功，数据库与外部记录一致。',
  failed: '操作失败，目标版本已变化或有操作待核实。',
  unknown: '结果未知，请保留操作号，待服务恢复后再查询。',
}
const status = ref<ControlReceipt['status']>()
const busy = ref(false)
const writing = ref(false)
const id = ref('')
const notice = useNotice()
let active = true
onBeforeUnmount(() => { active = false })
watch(id, notice.dismiss, { flush: 'sync' })
async function run(write: boolean) {
  if (busy.value) return
  writing.value = write
  notice.dismiss()
  busy.value = true
  status.value = 'pending'
  try {
    if (write) id.value = crypto.randomUUID()
    const result = write
      ? await submitCheck({ operationId: id.value, targetId: crypto.randomUUID(), action: 'grant', expectedVersion: 0 })
      : await lookupCheck(id.value)
    status.value = result.status
  } catch {
    status.value = 'unknown'
  } finally {
    busy.value = false
    if (active && id.value && (status.value === 'unknown' || status.value === 'pending')) {
      const operation = id.value
      notice.snackbar(operation, '可按原操作号核实进度', {
        label: '立即核实',
        run: () => { if (active && id.value === operation) void run(false) },
      })
    }
  }
}
</script>

<template>
  <section class="mx-auto max-w-xl space-y-6 py-8">
    <header class="space-y-2">
      <h1 class="text-2xl font-semibold">核实控制操作</h1>
      <p class="text-sm text-muted-foreground">仅用于本机测试。每次检查使用新的模拟对象，不改变真实账号权限。</p>
    </header>
    <div class="space-y-4 rounded-lg border bg-card p-5">
      <label class="block space-y-2">
        <span class="font-medium">操作号</span>
        <input v-model.trim="id" :disabled="busy" placeholder="粘贴已有操作号，或开始新检查" class="min-h-11 w-full rounded-md border border-input px-3 text-sm" @input="status = undefined" />
      </label>
      <p role="status" class="text-sm">{{ status ? messages[status] : '查询只读取结果，不会再次提交。' }}</p>
      <div class="flex flex-wrap gap-3">
        <BusyButton :busy="busy" :pending="writing ? '提交中…' : '查询中…'" @click="run(!id)">{{ id ? '查询结果' : '模拟授权' }}</BusyButton>
        <Button v-if="status === 'succeeded' || status === 'failed'" variant="outline" @click="id = ''; status = undefined">新检查</Button>
      </div>
    </div>
  </section>
</template>
