<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import type { PolicyEntry } from '@toprefs-customizer/contracts'
import type { Operator } from '@/api/admin'
import { policies, savePolicy } from '@/api/admin/drafts'
import { ApiRequestError } from '@/api/client'
import { Button } from '@/components/ui/button'
import { BusyButton } from '@/components/ui/feedback'

const props = defineProps<{ user: Operator }>()
const emit = defineEmits<{ denied: [] }>()
const items = ref<PolicyEntry[]>([])
const scope = ref<number | null>(null)
const selected = computed(() => items.value.find(item => item.account === scope.value))
const layers = ref(0)
const characters = ref(0)
const error = ref('')
const message = ref('')
const busy = ref(false)
let alive = true
onBeforeUnmount(() => { alive = false })
function select(account: number | null) {
  scope.value = account
  const effective = selected.value?.policy ?? items.value[0].policy!
  layers.value = effective.maxLayersPerRegion
  characters.value = effective.maxCharactersPerLayer
  message.value = error.value = ''
}
async function run(mode: 'load' | 'save' | 'reset') {
  if (busy.value) return
  busy.value = true
  message.value = error.value = ''
  try {
    if (mode !== 'load') {
      const policy = mode === 'reset' ? null : { maxLayersPerRegion: layers.value, maxCharactersPerLayer: characters.value }
      await savePolicy(props.user, selected.value!, policy)
    }
    if (!alive) return
    items.value = (await policies(props.user)).items
    select(scope.value)
    if (mode !== 'load') message.value = (mode === 'reset' ? '已取消例外' : '已保存') + ' · 版本 ' + selected.value!.version
  } catch (cause) {
    if (!alive) return
    if (cause instanceof ApiRequestError && ['unauthorized', 'forbidden'].includes(cause.code)) return emit('denied')
    error.value = cause instanceof ApiRequestError && cause.code === 'conflict' ? '版本已更新，请重新加载后核对。' : '未能确认结果，请重新加载后核对。'
  } finally { busy.value = false }
}
onMounted(() => run('load'))
</script>

<template>
  <section class="admin-surface space-y-5 rounded-xl border border-border bg-card p-4 sm:p-6">
    <div class="flex flex-wrap justify-between gap-3">
      <div class="space-y-1">
        <h2 class="text-lg font-semibold">编辑上限</h2>
        <p class="text-sm text-muted-foreground">新建和复制使用当前上限。已打开和已保存的设计沿用原版本，保存份数单独设置。</p>
      </div>
      <Button variant="outline" :disabled="busy" @click="run('load')">重新加载</Button>
    </div>
    <p v-if="error" role="alert" class="text-warn">{{ error }}</p>
    <div v-if="selected" class="grid items-start gap-5 md:grid-cols-2">
      <div class="grid gap-2">
        <Button v-for="item in items" :key="item.account ?? 'default'" :disabled="busy" :aria-pressed="scope === item.account"
          :variant="scope === item.account ? 'secondary' : 'outline'" class="h-auto min-h-11 flex-wrap justify-between" @click="select(item.account)">
          <span>{{ item.account ? '账号 ' + item.account : '全站默认' }}</span>
          <span>{{ item.policy ? item.policy.maxLayersPerRegion + ' 层 · ' + item.policy.maxCharactersPerLayer + ' 码点' : '跟随默认' }}</span>
        </Button>
      </div>
      <form class="space-y-4 text-sm" @submit.prevent="run('save')">
        <h3 class="font-semibold">{{ scope ? '账号 ' + scope + ' 例外' : '全站默认' }} · 版本 {{ selected.version }}</h3>
        <fieldset :disabled="busy" class="grid gap-4 [&_input]:min-h-11 [&_input]:w-full [&_input]:rounded-md [&_input]:border [&_input]:border-border-strong [&_input]:px-3">
          <label class="grid gap-1">每区域图层数（1–20）<input v-model.number="layers" required type="number" min="1" max="20" /></label>
          <label class="grid gap-1">每文字层 Unicode 码点（1–100）<input v-model.number="characters" required type="number" min="1" max="100" /></label>
          <div class="flex flex-wrap items-center gap-2">
            <BusyButton type="submit" :busy="busy" pending="处理中…">保存上限</BusyButton>
            <Button v-if="scope && selected.policy" type="button" variant="outline" @click="run('reset')">取消例外</Button>
          </div>
        </fieldset>
        <p role="status">{{ message }}</p>
      </form>
    </div>
  </section>
</template>
