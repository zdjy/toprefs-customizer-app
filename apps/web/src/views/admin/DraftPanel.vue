<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, toRaw } from 'vue'
import type { DraftDetail, DraftList, ProductDraft } from '@toprefs-customizer/contracts'
import { Plus, PackageOpen } from 'lucide-vue-next'
import { Button } from '@/components/ui/button'
import { BusyButton } from '@/components/ui/feedback'
import { ApiRequestError } from '@/api/client'
import { readAccess, type Operator } from '@/api/admin'
import { drafts, detail, preview, resource, saveDraft, uploadAsset } from '@/api/admin/drafts'
import type { DraftPreview, DraftPurpose } from '@toprefs-customizer/contracts'
import AvailabilityPanel from './AvailabilityPanel.vue'
import PublishPanel from './PublishPanel.vue'
import DraftGeometry from './DraftGeometry.vue'
import PreviewPanel from './DraftPreview.vue'

const props = defineProps<{ user: Operator }>()
const emit = defineEmits<{ denied: [] }>()
const list = ref<DraftList>()
const current = ref<DraftDetail>()
const form = ref<ProductDraft>()
const busy = ref(false)
const status = ref('')
const error = ref('')
const revision = ref(1)
const latest = computed(() => list.value?.items.find(item => item.id === current.value?.id)?.revision ?? 1)
const dirty = computed(() => form.value && JSON.stringify(form.value) !== JSON.stringify(current.value?.draft))
let pending: { key: string; operation: string } | undefined
let alive = true
const shown = ref<DraftPreview>()
const urls = ref<Record<string, string>>({})
function release() {
  for (const url of Object.values(urls.value)) URL.revokeObjectURL(url)
  urls.value = {}
  shown.value = undefined
}
onBeforeUnmount(() => { alive = false; release() })
async function stillAuthorized() {
  if (!alive) return false
  const access = await readAccess(props.user.owner)
  if (!alive) return false
  if (access.version === props.user.version) return true
  emit('denied')
  return false
}
function upload(purpose: DraftPurpose, target: string, file: File) {
  void run(async () => {
    const asset = await uploadAsset(props.user, current.value!.id, purpose, file)
    const draft = form.value!
    draft.assets = draft.assets.filter(item => item.purpose !== purpose || item.target !== target)
    draft.assets.push({ ...asset, target })
    release()
  })
}
function show() {
  void run(async () => {
    release()
    const data = await preview(props.user, current.value!.id, revision.value)
    const files: [string, Blob][] = []
    for (const asset of data.draft.assets) {
      if (!alive) return
      files.push([asset.id, await resource(props.user, data, asset)])
    }
    if (!await stillAuthorized()) return
    for (const [id, file] of files) urls.value[id] = URL.createObjectURL(file)
    shown.value = data
  })
}
function fieldLabel(field = '') {
  const labels: Record<string, string> = { name: '商品名称', style: '款式', specifications: '规格', palette: '配色', assets: '素材', font: '字体', faces: '设计面' }
  const [, faceIndex, , regionIndex] = field.split('.')
  const face = form.value?.faces[Number(faceIndex)]
  if (!face) return labels[field]
  return [face.name, face.regions[Number(regionIndex)]?.name, field.endsWith('polygon') ? '轮廓' : ''].filter(Boolean).join(' · ')
}

async function run(action: () => Promise<void>) {
  if (busy.value) return
  busy.value = true
  error.value = status.value = ''
  try { await action() } catch (cause) {
    if (!alive) return
    if (cause instanceof ApiRequestError) {
      if (['unauthorized', 'forbidden'].includes(cause.code)) return emit('denied')
      if (cause.code === 'conflict') error.value = '其他窗口已保存更新。输入已保留，请先复制修改，再打开最新修订。'
      else if (cause.code === 'invalid_request') error.value = [fieldLabel(cause.reason), cause.message].filter(Boolean).join(' · ')
      else error.value = '未能确认结果，请检查连接后重试。'
    } else error.value = '操作未完成，请重试。'
  } finally { busy.value = false }
}
function refresh() { return run(async () => { list.value = await drafts(props.user) }) }
onMounted(refresh)
function edit(item?: DraftDetail) {
  release()
  current.value = item
  revision.value = item?.revision ?? 1
  form.value = structuredClone(toRaw(item?.draft ?? list.value!.template))
  status.value = error.value = ''
  pending = undefined
}
function mayLeave() { return !dirty.value || window.confirm('放弃尚未保存的输入？') }
function open(id: string, version?: number) {
  if (mayLeave()) void run(async () => {
    const data = await detail(props.user, id, version)
    if (!await stillAuthorized()) return
    const item = list.value?.items.find(row => row.id === id)
    if (item && data.revision > item.revision) Object.assign(item, { ...data, name: data.draft.name })
    edit(data)
  })
}
function published(version: string, source: number) {
  if (!current.value) return
  current.value.publishedVersion = version
  current.value.publishedRevision = source
}
function correct() {
  const item = current.value
  if (!item?.publishedRevision || !mayLeave()) return
  void run(async () => {
    const source = await detail(props.user, item.id, item.publishedRevision)
    if (!await stillAuthorized()) return
    if (source.publishedVersion !== item.publishedVersion) {
      error.value = '发布版本已变化，请打开最新修订后再建立修正草稿。'
      return
    }
    edit(source)
    status.value = '已载入发布修订 ' + source.revision + '，修改后请保存为新修订。'
  })
}
function close() {
  if (!mayLeave()) return
  release()
  form.value = current.value = undefined
  void refresh()
}
function save() {
  void run(async () => {
    const key = JSON.stringify(form.value)
    if (pending?.key !== key) pending = { key, operation: crypto.randomUUID() }
    const base = current.value && { ...current.value, revision: latest.value }
    const saved = await saveDraft(props.user, base, form.value!, pending.operation)
    if (!await stillAuthorized()) return
    edit(saved)
    const items = list.value!.items
    const index = items.findIndex(item => item.id === saved.id)
    if (index >= 0) items.splice(index, 1)
    items.unshift({ ...saved, name: saved.draft.name })
    status.value = '已保存修订 ' + saved.revision
  })
}
</script>

<template>
  <section class="admin-surface space-y-5 rounded-xl border border-border bg-card p-4 sm:p-6">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h2 class="text-lg font-semibold">商品草稿</h2>
        <p class="text-sm text-muted-foreground">本机合成模板，仅本人可见。保存和预览不影响线上商品。</p>
      </div>
      <Button v-if="form" variant="outline" :disabled="busy" @click="close">返回列表</Button>
      <Button v-else-if="list" :disabled="busy" @click="edit()"><Plus aria-hidden="true" />新建草稿</Button>
      <Button v-else variant="outline" :disabled="busy" @click="refresh">重新加载</Button>
    </div>
    <div v-if="error" role="alert" class="rounded-lg border border-warn-border bg-warn-soft p-3 text-sm text-warn">{{ error }}</div>
    <div v-if="!form && list" class="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
      <p v-if="!list.items.length" class="text-sm text-muted-foreground">还没有草稿，可从双面练习板开始。</p>
      <Button v-for="item in list.items" :key="item.id" variant="outline" class="h-auto min-w-0 justify-start p-4" :disabled="busy" @click="open(item.id)">
        <PackageOpen aria-hidden="true" /><span class="truncate">{{ item.name }}</span>
        <span class="ml-auto text-muted-foreground">修订 {{ item.revision }}</span>
      </Button>
    </div>
    <fieldset v-if="form" class="min-w-0 space-y-5" :disabled="busy">
      <div v-if="current" class="flex flex-wrap items-center gap-3 text-sm">
        <label>修订号 <input v-model.number="revision" type="number" min="1" :max="latest" class="min-h-11 w-20 rounded-md border border-border-strong px-2" /></label>
        <Button variant="outline" @click="open(current.id, revision)">打开修订</Button>
        <Button variant="outline" @click="show">预览草稿</Button>
        <Button variant="ghost" @click="open(current.id)">打开最新修订</Button>
        <Button v-if="current.publishedRevision" variant="outline" @click="correct">从当前版本建立修正草稿</Button>
        <span class="min-w-0 break-all text-muted-foreground">{{ current.publishedVersion ? '线上版本 ' + current.publishedVersion : '未发布' }}</span>
      </div>
      <div class="grid gap-4 text-sm sm:grid-cols-2 [&_input]:min-h-11 [&_input]:w-full [&_input]:rounded-md [&_input]:border [&_input]:border-border-strong [&_input]:px-3 [&_label]:grid [&_label]:gap-1.5">
        <label>商品名称<input v-model="form.name" maxlength="100" placeholder="输入商品名称" /></label>
        <label>款式<input v-model="form.style" maxlength="100" /></label>
        <label>规格（逗号分隔）<input :value="form.specifications.join('，')" @input="form.specifications = ($event.target as HTMLInputElement).value.split(/[,，]/)" /></label>
        <label>展示方式<select v-model="form.display" class="min-h-11 rounded-md border border-border-strong bg-card px-3"><option value="all">全部设计面</option><option value="single">逐面查看</option></select></label>
      </div>
      <PreviewPanel v-if="shown" :key="shown.previewId" :data="shown" :urls="urls" />
      <DraftGeometry :key="[current?.id, current?.revision].join()" :form="form" :saved="!!current" @upload="upload" />
      <div class="flex flex-wrap items-center gap-3 border-t border-border pt-4">
        <BusyButton :busy="busy" pending="处理中…" @click="save">{{ current && current.revision < latest ? '从此修订保存为新草稿' : '保存草稿' }}</BusyButton>
        <p v-if="dirty && current" class="text-sm text-muted-foreground">修改后请保存并重新检查</p>
        <p role="status" class="text-sm text-muted-foreground">{{ dirty ? '有未保存的修改' : status || '当前修订 ' + current?.revision }}</p>
      </div>
    </fieldset>
    <PublishPanel v-if="current && current.revision === latest && !dirty" :key="[current.id, current.revision, user.owner, user.version].join()"
      :draft="current" :user="user" :disabled="busy" @published="published" @denied="emit('denied')" />
    <AvailabilityPanel v-if="list && !form" :key="user.owner + ':' + user.version" :user="user" @denied="emit('denied')" />
  </section>
</template>
