<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { RouterLink, useRouter } from 'vue-router'
import { Copy, Download, FileDown, ImageDown, MoreHorizontal, Pencil, X } from 'lucide-vue-next'
import { Button } from '@/components/ui/button'
import { ActionPicker } from '@/components/ui/feedback'

export interface DesignCardItem {
  id: string
  designName: string
  name: string
  label: string
  image: string
  revision: number
  listed: boolean
}

const props = defineProps<{
  design: DesignCardItem
  compact: boolean
  previewUrl?: string
}>()

const emit = defineEmits<{
  download: [kind: 'effect' | 'production', design: DesignCardItem]
}>()

const router = useRouter()
const sheet = ref<HTMLDialogElement>()
const sheetTrigger = ref<InstanceType<typeof Button>>()
const sheetOpen = ref(false)

const downloadActions = ['下载效果图', '下载制版资料'] as const
const manageActions = ['改名', '复制'] as const

const primaryLabel = computed(() => (props.design.listed ? '继续编辑' : '只读查看'))
const specSummary = computed(() => {
  const sameAsProduct = props.design.designName.trim() === props.design.name.trim()
  if (props.design.label) return sameAsProduct ? props.design.label : `${props.design.name} · ${props.design.label}`
  return props.design.name
})

function openSheet(): void {
  sheetOpen.value = true
  sheet.value?.showModal()
}

function closeSheet(restoreFocus = false): void {
  sheetOpen.value = false
  sheet.value?.close()
  if (restoreFocus) sheetTrigger.value?.$el.focus({ preventScroll: true })
}

watch(() => props.compact, isCompact => {
  if (!isCompact) closeSheet(false)
})

function onDownloadSelect(item: (typeof downloadActions)[number]): void {
  emit('download', item === '下载效果图' ? 'effect' : 'production', props.design)
}

function onManageSelect(item: (typeof manageActions)[number]): void {
  void router.push({
    name: 'saved-design',
    params: { designId: props.design.id },
    query: { action: item === '改名' ? 'rename' : 'copy' },
  })
}

function pickFromSheet(kind: 'effect' | 'production'): void {
  closeSheet(true)
  emit('download', kind, props.design)
}
</script>

<template>
  <template v-if="compact">
    <Button
      as-child
      variant="secondary"
      class="min-h-11 min-w-0 flex-1 rounded-lg px-2.5 text-[13px] font-medium text-foreground hover:bg-foreground hover:text-background"
    >
      <RouterLink :to="{ name: 'saved-design', params: { designId: design.id } }">
        {{ primaryLabel }}<span class="sr-only"> {{ design.designName }}</span>
      </RouterLink>
    </Button>
    <Button
      ref="sheetTrigger"
      type="button"
      variant="secondary"
      size="icon"
      class="size-11 shrink-0 rounded-lg text-foreground hover:bg-muted"
      :aria-label="'下载与更多操作 ' + design.designName"
      :title="'下载与更多操作：' + design.designName"
      aria-haspopup="dialog"
      @click="openSheet"
    >
      <MoreHorizontal aria-hidden="true" />
    </Button>
    <dialog
      ref="sheet"
      :aria-label="'操作 ' + design.designName"
      data-layer="sheet"
      class="fixed inset-x-0 top-auto bottom-0 m-0 max-h-[85dvh] w-full max-w-none overflow-y-auto rounded-t-2xl bg-card p-3.5 pb-[calc(0.875rem+env(safe-area-inset-bottom))] text-card-foreground backdrop:bg-black/40"
      @click.self="closeSheet(true)"
      @cancel.prevent="closeSheet(true)"
    >
      <div class="mb-2 flex items-center gap-3 border-b border-border pb-3">
        <div class="studio-plinth-mini grid size-12 shrink-0 place-items-center overflow-hidden rounded-lg border border-border p-1">
          <img
            v-if="sheetOpen"
            :src="previewUrl || design.image"
            alt=""
            width="44"
            height="44"
            class="studio-artwork size-full object-contain"
          />
        </div>
        <div class="min-w-0 flex-1">
          <h2 class="truncate text-sm font-semibold text-foreground">{{ design.designName }}</h2>
          <p class="mt-0.5 truncate text-xs tabular-nums text-muted-foreground">
            修订 {{ design.revision }} · {{ specSummary }}
          </p>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label="关闭操作菜单"
          title="关闭"
          class="size-11 shrink-0 rounded-lg text-secondary-foreground hover:bg-secondary hover:text-foreground"
          @click="closeSheet(true)"
        >
          <X class="size-4.5" aria-hidden="true" />
        </Button>
      </div>
      <p class="px-2.5 pt-1 pb-1 text-xs font-semibold text-muted-foreground">导出文件</p>
      <Button
        type="button"
        variant="ghost"
        aria-label="下载效果图"
        class="h-auto min-h-12 w-full items-start justify-start gap-2.5 px-2.5 py-2.5 text-left"
        @click="pickFromSheet('effect')"
      >
        <ImageDown class="mt-0.5 size-4 shrink-0 text-secondary-foreground" aria-hidden="true" />
        <span class="flex flex-col">
          <span class="text-sm font-medium text-foreground">下载效果图</span>
          <span class="text-xs font-normal text-muted-foreground">PNG 预览图，适合核对与展示</span>
        </span>
      </Button>
      <Button
        type="button"
        variant="ghost"
        aria-label="下载制版资料"
        class="h-auto min-h-12 w-full items-start justify-start gap-2.5 px-2.5 py-2.5 text-left"
        @click="pickFromSheet('production')"
      >
        <FileDown class="mt-0.5 size-4 shrink-0 text-secondary-foreground" aria-hidden="true" />
        <span class="flex flex-col">
          <span class="text-sm font-medium text-foreground">下载制版资料</span>
          <span class="text-xs font-normal text-muted-foreground">审稿 ZIP 包，含原图与尺寸清单</span>
        </span>
      </Button>
      <template v-if="design.listed">
        <p class="px-2.5 pt-2.5 pb-1 text-xs font-semibold text-muted-foreground">作品管理</p>
        <Button
          as-child
          variant="ghost"
          class="h-auto min-h-12 w-full items-start justify-start gap-2.5 px-2.5 py-2.5 text-left"
        >
          <RouterLink
            :to="{ name: 'saved-design', params: { designId: design.id }, query: { action: 'rename' } }"
            @click="closeSheet(false)"
          >
            <Pencil class="mt-0.5 size-4 shrink-0 text-secondary-foreground" aria-hidden="true" />
            <span class="flex flex-col">
              <span class="text-sm font-medium text-foreground">改名</span>
              <span class="text-xs font-normal text-muted-foreground">在编辑页修改并保存新名称</span>
            </span>
            <span class="sr-only"> {{ design.designName }}</span>
          </RouterLink>
        </Button>
        <Button
          as-child
          variant="ghost"
          class="h-auto min-h-12 w-full items-start justify-start gap-2.5 px-2.5 py-2.5 text-left"
        >
          <RouterLink
            :to="{ name: 'saved-design', params: { designId: design.id }, query: { action: 'copy' } }"
            @click="closeSheet(false)"
          >
            <Copy class="mt-0.5 size-4 shrink-0 text-secondary-foreground" aria-hidden="true" />
            <span class="flex flex-col">
              <span class="text-sm font-medium text-foreground">复制</span>
              <span class="text-xs font-normal text-muted-foreground">沿用原规格，首存后计入份数</span>
            </span>
            <span class="sr-only"> {{ design.designName }}</span>
          </RouterLink>
        </Button>
      </template>
      <Button type="button" variant="outline" class="mt-2.5 min-h-11 w-full" @click="closeSheet(true)">
        取消
      </Button>
    </dialog>
  </template>

  <template v-else>
    <Button
      as-child
      variant="secondary"
      class="min-h-9 min-w-0 flex-1 rounded-lg px-3 text-[13px] font-medium text-foreground hover:bg-foreground hover:text-background"
    >
      <RouterLink :to="{ name: 'saved-design', params: { designId: design.id } }">
        {{ primaryLabel }}<span class="sr-only"> {{ design.designName }}</span>
      </RouterLink>
    </Button>
    <ActionPicker
      :label="'下载 ' + design.designName"
      :items="downloadActions"
      :compact="false"
      class="[&>button]:size-9 [&>button]:min-h-9 [&>button]:rounded-lg [&>button]:border-transparent [&>button]:bg-transparent [&>button]:p-0 [&>button]:text-secondary-foreground [&>button]:hover:bg-secondary [&>button]:hover:text-foreground"
      @select="onDownloadSelect"
    >
      <template #trigger><Download aria-hidden="true" /></template>
      <template #default="{ item }">
        <component
          :is="item === '下载效果图' ? ImageDown : FileDown"
          class="mt-0.5 size-4 shrink-0 text-secondary-foreground"
          aria-hidden="true"
        />
        <span class="flex flex-col">
          <span class="text-[13px] font-medium leading-snug text-foreground">{{ item }}</span>
          <span class="text-xs font-normal leading-snug text-muted-foreground">
            {{ item === '下载效果图' ? 'PNG 预览图，适合核对与展示' : '审稿 ZIP 包，含原图与尺寸清单' }}
          </span>
        </span>
      </template>
    </ActionPicker>
    <ActionPicker
      v-if="design.listed"
      :label="'更多操作 ' + design.designName"
      :items="manageActions"
      :compact="false"
      class="[&>button]:size-9 [&>button]:min-h-9 [&>button]:rounded-lg [&>button]:border-transparent [&>button]:bg-transparent [&>button]:p-0 [&>button]:text-secondary-foreground [&>button]:hover:bg-secondary [&>button]:hover:text-foreground"
      @select="onManageSelect"
    >
      <template #trigger><MoreHorizontal aria-hidden="true" /></template>
      <template #default="{ item }">
        <component
          :is="item === '改名' ? Pencil : Copy"
          class="mt-0.5 size-4 shrink-0 text-secondary-foreground"
          aria-hidden="true"
        />
        <span class="flex flex-col">
          <span class="text-[13px] font-medium leading-snug text-foreground">{{ item }}</span>
          <span class="text-xs font-normal leading-snug text-muted-foreground">
            {{ item === '改名' ? '在编辑页修改并保存新名称' : '沿用原规格，首存后计入份数' }}
          </span>
        </span>
      </template>
    </ActionPicker>
  </template>
</template>
