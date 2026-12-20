<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref } from 'vue'
import { useRouter } from 'vue-router'
import type { MallItem } from '@toprefs-customizer/contracts'
import { catalog, mallError, mallImage } from '@/api/mall'
import { availability } from '@/api/mall/availability'
import { useEditorStore } from '@/stores/editor'
import { Button } from '@/components/ui/button'
import { ArrowLeftRight } from 'lucide-vue-next'

const editor = useEditorStore()
const router = useRouter()
const emit = defineEmits<{ login: []; switched: [] }>()
const dialog = ref<HTMLDialogElement>()
const query = ref('')
const choices = ref<MallItem[]>([])
const selected = ref<MallItem>()
const variant = ref('')
const loading = ref(false)
const preparing = ref(false)
const navigating = ref(false)
const message = ref('')
const ready = computed(() => selected.value && (!selected.value.variants.length || !!variant.value))
let attempt = 0
function cancel() {
  if (navigating.value) return
  attempt++
  preparing.value = false
  selected.value = undefined
  choices.value = []
  dialog.value?.close()
}
onBeforeUnmount(() => { attempt++ })
async function search() {
  const id = ++attempt
  loading.value = true
  message.value = ''
  selected.value = undefined
  try {
    const items = await catalog(query.value.trim())
    if (id !== attempt) return
    choices.value = items.filter(item => item.designable)
    if (!choices.value.length) message.value = '没有可设计的商品，请更换名称或编号。'
  } catch (error) {
    if (id === attempt) message.value = mallError(error)
  } finally { if (id === attempt) loading.value = false }
}
function open() {
  if (!editor.readOnly && !editor.confirmPanel()) return
  query.value = ''
  dialog.value?.showModal()
  void search()
}
function choose(item: MallItem) {
  selected.value = item
  const available = item.variants.filter(row => row.designable !== false)
  variant.value = available.length === 1 ? available[0].id : ''
  message.value = ''
}
async function change(save: boolean) {
  const target = selected.value
  if (!target || preparing.value || !ready.value) return
  const id = ++attempt
  const variantId = variant.value || null
  const original = editor.document
  const name = editor.designName
  const binding = editor.contextId
  const sameDraft = () => original === editor.document && name === editor.designName && binding === editor.contextId
  preparing.value = true
  message.value = ''
  try {
    if (editor.savePending() && !save) throw Error('请先核对上次保存结果。')
    if (save) {
      const needsLogin = await editor.save()
      if (id !== attempt) return
      if (needsLogin) return emit('login')
      if (editor.conflict) return cancel()
      if (!sameDraft() || editor.changed || !editor.saved || editor.readOnly || editor.savePending()) {
        message.value = editor.saveMessage || '原设计尚未保存，请重试。'
        return
      }
    }
    const account = await editor.checkIdentity()
    if (id !== attempt) return
    if (editor.owner && account !== editor.owner) throw Error('账号已变化，请登录原账号后重试。')
    const initial = await availability(target.id)
    if (id !== attempt) return
    if (!initial.listed) throw Error('目标商品已下架，请重新选款。')
    const preload = await editor.preloadProduct(target, variantId)
    if (id !== attempt) return
    const [latest, owner] = await Promise.all([availability(target.id), editor.checkIdentity()])
    if (id !== attempt) return
    if (!latest.listed || latest.version !== initial.version) throw Error('目标商品已下架或换版，请重新选款。')
    if (!sameDraft() || owner !== account) throw Error('原稿或账号已变化，请核对后重试。')
    const prepared = await editor.prepareProduct(target.id, variantId, preload)
    if (id !== attempt) return
    const [state, currentAccount] = await Promise.all([availability(target.id), editor.checkIdentity()])
    if (id !== attempt) return
    if (!state.listed || state.version !== prepared.version || state.version !== initial.version) throw Error('目标商品已下架或换版，请重新选款。')
    if (!sameDraft() || account !== currentAccount) throw Error('原稿或账号已变化，请核对后重试。')
    const path = router.resolve({ name: 'editor', params: { productId: target.id }, query: variantId ? { variant: variantId } : {} }).fullPath
    if (path === router.currentRoute.value.fullPath) {
      prepared.apply()
      emit('switched')
      cancel()
      return
    }
    navigating.value = true
    editor.handoff = { path, apply: prepared.apply }
    try {
      if (await router.push(path)) throw Error('换款已中止。')
      await nextTick()
    } finally {
      editor.handoff = undefined
      navigating.value = false
    }
  } catch (error) {
    if (id === attempt) message.value = (save && !editor.changed && editor.saved ? '原设计已保存。' : '') +
      (error instanceof Error ? error.message : '换款失败，请重试。') + ' 原画面已保留。'
  } finally { if (id === attempt) preparing.value = false }
}
function resume() {
  if (dialog.value?.open && selected.value) void change(true)
}
defineExpose({ resume })
</script>

<template>
  <Button variant="outline" class="min-h-11 max-lg:px-2.5" aria-haspopup="dialog" :disabled="editor.busy || editor.saving || editor.importing || editor.dragging" @click="open">
    <ArrowLeftRight class="size-4" aria-hidden="true" />换款
  </Button>
  <dialog ref="dialog" aria-labelledby="switch-title" class="m-auto max-h-[85dvh] w-11/12 max-w-xl overflow-y-auto rounded-xl border bg-card p-4 text-sm text-card-foreground shadow-lg backdrop:bg-black/40 sm:p-6" @cancel.prevent="cancel">
    <h2 id="switch-title" class="mb-4 text-lg font-semibold">{{ selected ? '确认换款' : '选择新款式' }}</h2>
    <template v-if="!selected">
      <form class="mb-3 flex gap-2" @submit.prevent="search">
        <input v-model="query" type="search" aria-label="商品名称或编号" placeholder="商品名称或编号" maxlength="60" class="min-h-11 min-w-0 flex-1 rounded-md border border-input bg-background px-3" />
        <Button type="submit" :disabled="loading">{{ loading ? '查询中…' : '查询' }}</Button>
      </form>
      <div v-if="!loading" class="grid max-h-[45dvh] gap-2 overflow-y-auto p-1 sm:grid-cols-2">
        <Button v-for="item in choices" :key="item.id" variant="outline" class="h-auto min-h-16 min-w-0 justify-start gap-3 p-2" @click="choose(item)">
          <img :src="mallImage(item, null)" alt="" class="size-12 shrink-0 rounded-md object-contain" />
          <span class="truncate">{{ item.name }}</span>
        </Button>
      </div>
    </template>
    <div v-else class="space-y-4">
      <div class="flex items-center gap-4">
        <img :src="mallImage(selected, variant || null)" alt="" class="size-20 rounded-lg bg-muted object-contain" />
        <p class="break-all font-medium">{{ selected.name }}</p>
      </div>
      <label v-if="selected.variants.length" class="grid gap-2">选择规格
        <select v-model="variant" class="min-h-11 w-full rounded-md border border-input bg-background px-3" :disabled="preparing">
          <option value="" disabled>请选择规格</option>
          <option v-for="row in selected.variants" :key="row.id" :value="row.id" :disabled="row.designable === false">{{ row.label }}</option>
        </select>
      </label>
      <p>新设计从空白画布开始。原设计已保存的版本仍可在“我的设计”中查看。</p>
      <p v-if="editor.readOnly">原商品已下架，当前修改无法保存。</p>
      <p v-else-if="editor.listingUnknown">原商品状态待核实，请恢复连接后保存。</p>
      <p v-if="preparing" role="status">正在核对商品并加载模板…</p>
    </div>
    <p v-if="message" role="alert" class="mt-3 text-sm text-warn">{{ message }}</p>
    <div class="mt-5 flex flex-wrap justify-end gap-2 [&_button]:min-h-11">
      <Button variant="ghost" :disabled="navigating" @click="cancel">取消</Button>
      <template v-if="selected">
        <Button variant="outline" :disabled="preparing" @click="selected = undefined; message = ''">重新选款</Button>
        <Button variant="outline" :disabled="!ready || preparing" @click="change(false)">{{ editor.changed ? '放弃修改并换款' : '直接换款' }}</Button>
        <Button v-if="editor.changed" :disabled="!ready || preparing || editor.readOnly || editor.listingUnknown" @click="change(true)">保存后换款</Button>
      </template>
    </div>
  </dialog>
</template>
