<script setup lang="ts">
import { computed, ref } from 'vue'
import { useEditorStore } from '@/stores/editor'
import { Button } from '@/components/ui/button'
import { ChevronDown, ChevronsDown, ChevronsUp, Copy, Image, ImagePlus, Trash2, Type } from 'lucide-vue-next'

defineProps<{ mobile: boolean }>()
const emit = defineEmits<{ close: []; locate: [hasLayer: boolean] }>()

const editor = useEditorStore()
const fileInput = ref<HTMLInputElement>()
const orderedLayers = computed(() => [...editor.layers].reverse())
const selectedIndex = computed(() => editor.layers.findIndex(layer => layer.id === editor.selectedId))
function locateIssue(regionId: string, layerId: string | null) {
  if (editor.locateCopyIssue(regionId, layerId)) emit('locate', layerId !== null)
}
async function upload(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (file) await editor.addImage(file)
  input.value = ''
}
</script>

<template>
  <aside class="flex flex-col bg-card lg:min-h-0 lg:flex-1" aria-label="设计工具">
    <div class="flex min-w-0 flex-col gap-4 px-4 pb-4 lg:min-h-0 lg:flex-1 lg:gap-5 lg:overflow-y-auto lg:pt-4">
      <div v-if="mobile" class="sticky top-0 z-10 -mb-3 flex items-center justify-between bg-card">
        <h2 class="font-semibold">图层</h2>
        <Button variant="ghost" size="icon" aria-label="收起面板" title="收起面板" @click="emit('close')"><ChevronDown aria-hidden="true" /></Button>
      </div>
      <section v-if="editor.copyLimitIssues.length" aria-label="副本超限项目" class="rounded-lg border border-destructive p-3">
        <h2 class="text-sm font-semibold text-destructive">副本超限项目（{{ editor.copyLimitIssues.length }}）</h2>
        <p class="mt-2 text-xs leading-relaxed text-muted-foreground">全部内容已保留。选择问题可定位到对应区域或文字图层，修正后再手动保存。</p>
        <ul class="mt-2 flex flex-col gap-1">
          <li v-for="issue in editor.copyLimitIssues" :key="issue.regionId + '-' + (issue.layerId ?? 'layers')">
            <Button type="button" variant="ghost" class="h-auto min-h-11 w-full flex-col items-start whitespace-normal px-2 py-2 text-left"
              @click="locateIssue(issue.regionId, issue.layerId)">
              <span class="wrap-anywhere text-xs font-medium">{{ issue.label }}</span>
              <span class="wrap-anywhere text-xs text-muted-foreground">{{ issue.message }}</span>
            </Button>
          </li>
        </ul>
      </section>
      <section v-if="!mobile" class="flex flex-col gap-3">
        <h2 class="text-sm font-semibold">添加图文</h2>
        <div class="grid grid-cols-2 gap-2">
          <Button data-testid="add-text" variant="outline" :disabled="!editor.context" @click="editor.addText"><Type aria-hidden="true" />添加文字</Button>
          <Button type="button" variant="outline" :disabled="editor.importing" @click="fileInput?.click()"><ImagePlus aria-hidden="true" />添加图片</Button>
          <input ref="fileInput" data-testid="image-file" class="sr-only" type="file" accept="image/png,image/jpeg,image/webp" tabindex="-1" aria-hidden="true" :disabled="editor.importing" @change="upload" />
        </div>
        <p class="text-xs leading-relaxed text-muted-foreground">{{ editor.importing ? '正在检查图片…' : 'PNG、JPG、WebP，每张不超过 10 MB、最长边 4096 像素。预览时图片只在本机处理。登录后保存设计时，会上传设计中使用的原图。' }}</p>
      </section>
      <p v-if="editor.productArt && !editor.productArt.baseColor" class="text-sm text-muted-foreground">合成练习板 · 商品图仅供试排，颜色以所选规格为准。</p>
      <fieldset v-else class="flex flex-col gap-3">
        <legend class="mb-3 text-sm font-semibold">{{ editor.productArt ? '商品示意图配色' : '底板配色' }}</legend>
        <div class="flex flex-wrap gap-2">
          <!-- 选中态用双环：外层墨色描边留出间隔，内层是色块自己的边界线，不只靠变大或系统圆点。 -->
          <label v-for="(color, index) in editor.context?.product.palette" :key="color" class="relative flex size-11 cursor-pointer items-center justify-center">
            <input
              type="radio" name="board-color" class="absolute inset-0 cursor-pointer opacity-0"
              :aria-label="`底板配色${index + 1}`" :value="color" :checked="editor.document?.color === color"
              @click="!editor.confirmPanel() && $event.preventDefault()" @change="editor.chooseColor(color)"
            />
            <span :class="['pointer-events-none flex items-center justify-center rounded-md border-2 p-1', editor.document?.color === color ? 'border-foreground' : 'border-transparent']" aria-hidden="true">
              <svg width="28" height="20" class="rounded-sm border border-input"><rect width="28" height="20" :fill="color" /></svg>
            </span>
          </label>
        </div>
      </fieldset>
      <section class="flex flex-col gap-3">
        <div class="flex items-center justify-between gap-2">
          <h2 class="text-sm font-semibold">当前区域图层</h2>
          <span class="text-xs tabular-nums text-muted-foreground" data-testid="layer-count">{{ editor.layers.length }} / {{ editor.context?.policy.maxLayersPerRegion }}</span>
        </div>
        <p v-if="!editor.layers.length" class="text-sm leading-relaxed text-muted-foreground">区域还是空白，先添加文字或图片。</p>
        <div v-else role="listbox" aria-label="当前图层，由上到下为前景到背景" class="flex flex-col gap-1">
          <button v-for="layer in orderedLayers" :key="layer.id" type="button" role="option" :aria-selected="editor.selectedId === layer.id" :data-layer-id="layer.id" :class="['flex min-h-11 w-full items-center gap-2 rounded-md border px-3 text-left text-sm', editor.selectedId === layer.id ? 'border-input bg-accent font-semibold' : 'border-transparent hover:bg-muted']" @click="editor.select(layer.id)">
            <component :is="layer.kind === 'text' ? Type : Image" class="size-4 shrink-0" aria-hidden="true" />
            <span class="truncate">{{ layer.kind === 'text' ? layer.text : '图片图层' }}</span>
          </button>
        </div>
        <div role="group" aria-label="图层操作" class="flex flex-wrap items-center gap-1">
          <Button variant="ghost" size="icon" aria-label="图层上移" title="图层上移" :disabled="!editor.selected || selectedIndex === editor.layers.length - 1" @click="editor.reorder(1)"><ChevronsUp aria-hidden="true" /></Button>
          <Button variant="ghost" size="icon" aria-label="图层下移" title="图层下移" :disabled="!editor.selected || selectedIndex <= 0" @click="editor.reorder(-1)"><ChevronsDown aria-hidden="true" /></Button>
          <Button variant="ghost" size="icon" aria-label="复制图层" title="复制图层" :disabled="!editor.selected" @click="editor.duplicate"><Copy aria-hidden="true" /></Button>
          <Button variant="ghost" size="icon" class="ml-auto text-destructive hover:bg-destructive/10 hover:text-destructive" aria-label="删除图层" title="删除图层" :disabled="!editor.selected" @click="editor.remove"><Trash2 aria-hidden="true" /></Button>
        </div>
      </section>
      <p class="text-xs leading-relaxed text-muted-foreground">图层操作可撤销。关闭页面后，未保存的修改将丢失。</p>
    </div>
  </aside>
</template>
