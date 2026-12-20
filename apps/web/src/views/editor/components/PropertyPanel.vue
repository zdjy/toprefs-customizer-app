<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { countCharacters, textAdjustmentLimits, type TextAdjustment, type EditorLayer } from '@toprefs-customizer/design-core'
import { useEditorStore } from '@/stores/editor'
import { Button } from '@/components/ui/button'
import {
  AlignCenterHorizontal, AlignCenterVertical, AlignEndHorizontal, AlignEndVertical, AlignStartHorizontal, AlignStartVertical,
  Check, ChevronDown, FlipHorizontal2, FlipVertical2, Image, Minus, Type,
} from 'lucide-vue-next'

defineProps<{ mobile: boolean }>()
const emit = defineEmits<{ close: [] }>()
const advanced = defineModel<boolean>('advanced', { required: true })
const editor = useEditorStore()
const draft = ref<EditorLayer>()
onBeforeUnmount(() => { editor.composing = false })
const adjustments = [
  { key: 'paragraphSpacingPct', label: '段落间距', unit: '%' },
  { key: 'letterSpacingPct', label: '文字间距', unit: '%' },
  { key: 'slantDeg', label: '字体倾斜', unit: '°' },
] as const
watch([() => editor.selected, () => editor.resetDraft, () => editor.dragging && editor.preview], () => {
  const layer = editor.dragging || editor.hasDraft ? editor.preview?.layer ?? editor.selected : editor.selected
  draft.value = layer ? { ...layer } : undefined
  if (draft.value?.kind === 'text') {
    draft.value.curveDeg ??= 0
    for (const { key } of adjustments) draft.value[key] ??= 0
  }
}, { immediate: true, flush: 'sync' })
const editing = computed(() => editor.composing || editor.hasDraft)
const lastField = ref('')
function slide(event: Event, key: TextAdjustment): void {
  const slider = event.target
  const layer = draft.value
  if (!(slider instanceof HTMLInputElement) || layer?.kind !== 'text') return
  lastField.value = key
  const candidate = { ...layer, [key]: slider.valueAsNumber }
  if (editor.previewPanel(candidate, 'slider')) draft.value = candidate
  else slider.value = String(layer[key] ?? 0)
}
function finishSlide(): void {
  const boundaryError = editor.error
  if (confirm() && boundaryError) editor.error = boundaryError
}
function straighten(): void {
  if (draft.value?.kind !== 'text') return
  draft.value.curveDeg = 0
  lastField.value = 'curveDeg'
  editor.previewPanel({ ...draft.value }, 'typography')
  confirm()
}
const justApplied = ref(false)
watch(() => editor.appliedRevision, (_, __, onCleanup) => {
  justApplied.value = true
  // Return to the neutral status after a brief acknowledgement.
  const timer = window.setTimeout(() => { justApplied.value = false }, 900)
  onCleanup(() => window.clearTimeout(timer))
})
watch(() => editor.selectedId, () => { justApplied.value = false })
function input(event: Event): void {
  const field = event.target
  if (!(field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement)) return
  if (!draft.value || editor.composing) return
  // Retain the original error location while an unrelated control is edited.
  const previous = editor.draftError && lastField.value !== field.name ? lastField.value : ''
  lastField.value = previous || field.name
  const candidate = { ...draft.value }
  if (Object.hasOwn(textAdjustmentLimits, field.name)) {
    editor.previewPanel(candidate, 'typography')
    draft.value.xMm = candidate.xMm
    draft.value.yMm = candidate.yMm
  } else {
    editor.previewPanel(candidate)
  }
  if (previous) editor.confirmPanel()
}
function finishComposition(event: CompositionEvent): void {
  editor.composing = false
  if (draft.value?.kind !== 'text' || !(event.target instanceof HTMLTextAreaElement)) return
  draft.value.text = event.target.value
  input(event)
}
function confirm(): boolean {
  return editor.confirmPanel()
}
function done(): void {
  if (!editing.value || editor.draftError || !confirm()) return
  const field = document.activeElement
  if (field instanceof HTMLTextAreaElement || field instanceof HTMLInputElement) field.blur()
}
function finishNumber(event: KeyboardEvent): void {
  if (event.isComposing || !(event.target instanceof HTMLInputElement) || event.target.type !== 'number') return
  event.preventDefault()
  confirm()
}
function fieldError(name: string): string {
  if (!editor.draftError || lastField.value !== name) return ''
  if (draft.value?.kind === 'text') {
    const angle = draft.value.curveDeg ?? 0
    for (const { key, label, unit } of adjustments) {
      const value = draft.value[key] ?? 0
      const { min, max } = textAdjustmentLimits[key]
      if (!Number.isInteger(value) || value < min || value > max) {
        return label + '应为 ' + min + unit + ' 至 ' + max + unit + ' 之间的整数。'
      }
    }
    if (!Number.isInteger(angle) || Math.abs(angle) > 180) return '弯曲角度应为 −180 至 180 之间的整数。'
  }
  if (name === 'fontSizeMm' && draft.value?.kind === 'text') {
    const size = draft.value.fontSizeMm
    if (!Number.isFinite(size) || size < 0.5 || size > 40) return '字号应在 0.5 至 40 mm 之间。'
  }
  return editor.draftError
}
function flip(axis: 'flipX' | 'flipY'): void {
  if (editor.confirmPanel() && editor.selected) editor.replace({ ...editor.selected, [axis]: !editor.selected[axis] })
}
</script>

<template>
  <aside class="flex flex-col bg-card lg:min-h-0 lg:flex-1" aria-label="图层属性">
    <h2 v-if="!mobile" class="px-4 pt-4 text-sm font-semibold">图层属性</h2>
    <p v-if="!draft" class="px-4 pb-4 pt-3 text-sm leading-relaxed text-muted-foreground">选择一个图层，调整文字、位置与尺寸，也可以直接在画布中移动。<span class="hidden lg:inline">选中后用方向键微调位置，按住 Shift 更精细。</span></p>
    <form v-else novalidate class="flex flex-col lg:min-h-0 lg:flex-1" @submit.prevent="done" @input="input" @focusout="confirm" @keydown.enter="finishNumber">
      <div class="flex flex-col gap-3 p-4 max-lg:pt-0 max-lg:[&_input]:text-base max-lg:[&_textarea]:text-base lg:min-h-0 lg:flex-1 lg:overflow-y-auto">
        <div v-if="mobile" class="sticky top-0 z-10 -mb-2 flex items-center gap-1 bg-card">
          <h2 class="mr-auto min-w-0 truncate text-sm font-semibold">{{ draft.kind === 'text' ? '编辑文字' : '图片尺寸与位置' }}</h2>
          <Button type="button" data-testid="finish-properties" variant="ghost" class="min-w-16 px-1 text-sm" aria-live="polite"
            :class="editor.draftError ? 'text-destructive' : editing ? 'font-semibold text-primary' : 'text-muted-foreground'"
            :aria-disabled="!editing || !!editor.draftError" @mousedown.prevent @click="done">
            <Check v-if="!editing" aria-hidden="true" :class="{ 'text-green-700': justApplied }" />
            {{ editor.draftError ? '请修正' : editing ? '完成' : '已应用' }}
          </Button>
          <Button type="button" variant="ghost" size="icon" aria-label="收起面板" title="收起面板" @click="confirm() && emit('close')"><ChevronDown aria-hidden="true" /></Button>
        </div>
        <p v-else class="flex items-center gap-1.5 text-xs text-muted-foreground">
          <component :is="draft.kind === 'text' ? Type : Image" class="size-3.5" aria-hidden="true" />
          {{ draft.kind === 'text' ? '文字图层' : '图片图层' }}
        </p>
        <template v-if="draft.kind === 'text'">
          <label for="layer-text" class="flex flex-col gap-1.5 text-sm">
            <span>文字 <span class="tabular-nums">{{ countCharacters(draft.text) }} / {{ editor.context?.policy.maxCharactersPerLayer }}</span></span>
            <textarea id="layer-text" v-model="draft.text" name="text" :aria-invalid="!!fieldError('text')" :aria-describedby="fieldError('text') ? 'property-error' : 'text-help'" data-testid="layer-text" rows="3" class="min-h-20 w-full resize-y max-lg:h-16 max-lg:min-h-16 rounded-md border border-input px-3 py-2" @compositionstart="editor.composing = true" @compositionend="finishComposition" />
            <span v-if="fieldError('text')" role="alert" data-testid="editor-error" id="property-error" class="text-xs leading-relaxed text-destructive">{{ fieldError('text') }}</span>
          </label>
          <p id="text-help" class="max-lg:sr-only text-xs leading-relaxed text-muted-foreground">目前支持横排的中英文、数字和标点。超出字数时不会自动截断，请自行删减。</p>
          <div class="flex items-end gap-3">
            <label class="flex min-w-0 flex-1 flex-col gap-1.5 text-xs">字号（mm）<input v-model.number="draft.fontSizeMm" name="fontSizeMm" :aria-invalid="!!fieldError('fontSizeMm')" :aria-describedby="fieldError('fontSizeMm') ? 'property-error' : undefined" aria-label="字号（mm）" type="number" inputmode="decimal" min="0.5" max="40" step="0.5" class="min-h-11 w-full min-w-0 rounded-md border border-input px-3 tabular-nums" /><span v-if="fieldError('fontSizeMm')" role="alert" data-testid="editor-error" id="property-error" class="text-xs leading-relaxed text-destructive">{{ fieldError('fontSizeMm') }}</span></label>
            <label class="flex shrink-0 items-center gap-2 text-xs"><span class="whitespace-nowrap">文字颜色</span><input v-model="draft.color" name="color" :aria-invalid="!!fieldError('color')" :aria-describedby="fieldError('color') ? 'property-error' : undefined" aria-label="文字颜色" type="color" @change="confirm" class="size-11 cursor-pointer rounded-md border border-input bg-card p-1" /><span v-if="fieldError('color')" role="alert" data-testid="editor-error" id="property-error" class="text-xs leading-relaxed text-destructive">{{ fieldError('color') }}</span></label>
          </div>
          <div v-for="{ key, label, unit } in adjustments" :key="key" class="grid grid-cols-[auto_1fr_5rem] items-center gap-x-2">
            <label :for="key" class="text-xs">{{ label }}（{{ unit }}）</label>
            <input type="range" v-bind="textAdjustmentLimits[key]" step="1" :value="draft[key]"
              :aria-label="label" :aria-valuetext="(draft[key] ?? 0) + unit"
              class="h-11 w-full min-w-0 cursor-pointer accent-primary" @input.stop="slide($event, key)" @change="finishSlide" />
            <input :id="key" v-model.number="draft[key]" type="number" :name="key" v-bind="textAdjustmentLimits[key]" step="1"
              :aria-invalid="!!fieldError(key)" :aria-describedby="fieldError(key) ? 'property-error' : undefined"
              class="min-h-11 w-full rounded-md border border-input px-2 text-center tabular-nums" />
            <span v-if="fieldError(key)" id="property-error" role="alert" data-testid="editor-error" class="col-span-full text-xs text-destructive">{{ fieldError(key) }}</span>
          </div>
          <div class="flex flex-col gap-1">
            <div class="flex items-center gap-2">
              <label for="curve-degrees" class="mr-auto text-xs">弯曲（度）</label>
              <input id="curve-degrees" v-model.number="draft.curveDeg" type="number" name="curveDeg"
                min="-180" max="180" step="1" :aria-invalid="!!fieldError('curveDeg')"
                :aria-describedby="fieldError('curveDeg') ? 'property-error' : 'curve-help'"
                class="min-h-11 w-20 rounded-md border border-input px-2 text-center tabular-nums disabled:opacity-50" />
              <Button type="button" variant="ghost" class="min-h-11 px-2" :disabled="draft.curveDeg === 0" @click="straighten">
                <Minus aria-hidden="true" />拉直
              </Button>
            </div>
            <div id="curve-help" class="flex items-center gap-3 text-xs text-muted-foreground">
              <span>下弯</span>
              <input type="range" min="-180" max="180" step="1" :value="draft.curveDeg" aria-label="文字弯曲"
                :aria-valuetext="(draft.curveDeg ?? 0) + ' 度'" class="h-11 min-w-0 flex-1 cursor-pointer accent-primary disabled:cursor-default"
                @input.stop="slide($event, 'curveDeg')" @change="finishSlide" />
              <span>上拱</span>
            </div>
            <span v-if="fieldError('curveDeg')" id="property-error" role="alert" data-testid="editor-error" class="text-xs text-destructive">{{ fieldError('curveDeg') }}</span>
          </div>
        </template>
        <Button v-if="mobile && draft.kind === 'text'" type="button" variant="ghost" class="justify-between px-0" :aria-expanded="advanced" @click="confirm() && (advanced = !advanced)">
          位置、旋转与对齐<ChevronDown :class="advanced && 'rotate-180'" aria-hidden="true" />
        </Button>
        <div v-show="!mobile || advanced || draft.kind === 'image'" class="contents">
        <div class="grid grid-cols-2 gap-3">
          <label class="flex flex-col gap-1.5 text-xs">横向位置（mm）<input v-model.number="draft.xMm" name="xMm" :aria-invalid="!!fieldError('xMm')" :aria-describedby="fieldError('xMm') ? 'property-error' : undefined" aria-label="横向位置（mm）" type="number" inputmode="decimal" step="0.5" class="min-h-11 w-full min-w-0 rounded-md border border-input px-3 tabular-nums" /><span v-if="fieldError('xMm')" role="alert" data-testid="editor-error" id="property-error" class="text-xs leading-relaxed text-destructive">{{ fieldError('xMm') }}</span></label>
          <label class="flex flex-col gap-1.5 text-xs">纵向位置（mm）<input v-model.number="draft.yMm" name="yMm" :aria-invalid="!!fieldError('yMm')" :aria-describedby="fieldError('yMm') ? 'property-error' : undefined" aria-label="纵向位置（mm）" type="number" inputmode="decimal" step="0.5" class="min-h-11 w-full min-w-0 rounded-md border border-input px-3 tabular-nums" /><span v-if="fieldError('yMm')" role="alert" data-testid="editor-error" id="property-error" class="text-xs leading-relaxed text-destructive">{{ fieldError('yMm') }}</span></label>
          <template v-if="draft.kind === 'image'">
            <label class="flex flex-col gap-1.5 text-xs">宽度（mm）<input v-model.number="draft.widthMm" name="widthMm" :aria-invalid="!!fieldError('widthMm')" :aria-describedby="fieldError('widthMm') ? 'property-error' : undefined" aria-label="宽度（mm）" type="number" inputmode="decimal" min="0.1" step="0.5" class="min-h-11 w-full min-w-0 rounded-md border border-input px-3 tabular-nums" /><span v-if="fieldError('widthMm')" role="alert" data-testid="editor-error" id="property-error" class="text-xs leading-relaxed text-destructive">{{ fieldError('widthMm') }}</span></label>
            <label class="flex flex-col gap-1.5 text-xs">高度（mm）<input v-model.number="draft.heightMm" name="heightMm" :aria-invalid="!!fieldError('heightMm')" :aria-describedby="fieldError('heightMm') ? 'property-error' : undefined" aria-label="高度（mm）" type="number" inputmode="decimal" min="0.1" step="0.5" class="min-h-11 w-full min-w-0 rounded-md border border-input px-3 tabular-nums" /><span v-if="fieldError('heightMm')" role="alert" data-testid="editor-error" id="property-error" class="text-xs leading-relaxed text-destructive">{{ fieldError('heightMm') }}</span></label>
          </template>
          <label class="flex flex-col gap-1.5 text-xs">旋转（度）<input v-model.number="draft.rotationDeg" name="rotationDeg" :aria-invalid="!!fieldError('rotationDeg')" :aria-describedby="fieldError('rotationDeg') ? 'property-error' : undefined" aria-label="旋转（度）" type="number" inputmode="decimal" min="-180" max="180" step="1" class="min-h-11 w-full min-w-0 rounded-md border border-input px-3 tabular-nums" /><span v-if="fieldError('rotationDeg')" role="alert" data-testid="editor-error" id="property-error" class="text-xs leading-relaxed text-destructive">{{ fieldError('rotationDeg') }}</span></label>
          <label class="flex flex-col gap-1.5 text-xs">不透明度<input v-model.number="draft.opacity" name="opacity" :aria-invalid="!!fieldError('opacity')" :aria-describedby="fieldError('opacity') ? 'property-error' : undefined" aria-label="不透明度" type="number" inputmode="decimal" min="0" max="1" step="0.1" class="min-h-11 w-full min-w-0 rounded-md border border-input px-3 tabular-nums" /><span v-if="fieldError('opacity')" role="alert" data-testid="editor-error" id="property-error" class="text-xs leading-relaxed text-destructive">{{ fieldError('opacity') }}</span></label>
        </div>
        <div class="grid grid-cols-2 gap-1 max-lg:[&_button]:px-0">
          <Button type="button" variant="ghost" :aria-pressed="draft.flipX" @click="flip('flipX')"><FlipHorizontal2 aria-hidden="true" />水平翻转</Button>
          <Button type="button" variant="ghost" :aria-pressed="draft.flipY" @click="flip('flipY')"><FlipVertical2 aria-hidden="true" />垂直翻转</Button>
        </div>
        <fieldset class="flex flex-col gap-2">
          <legend class="mb-2 text-xs font-semibold text-muted-foreground">对齐区域</legend>
          <div class="grid grid-cols-3 gap-1">
            <Button type="button" variant="ghost" size="icon" class="w-full" aria-label="靠左" title="靠左" @click="editor.align('left')"><AlignStartVertical aria-hidden="true" /></Button>
            <Button type="button" variant="ghost" size="icon" class="w-full" aria-label="水平居中" title="水平居中" @click="editor.align('center')"><AlignCenterVertical aria-hidden="true" /></Button>
            <Button type="button" variant="ghost" size="icon" class="w-full" aria-label="靠右" title="靠右" @click="editor.align('right')"><AlignEndVertical aria-hidden="true" /></Button>
            <Button type="button" variant="ghost" size="icon" class="w-full" aria-label="靠上" title="靠上" @click="editor.align('top')"><AlignStartHorizontal aria-hidden="true" /></Button>
            <Button type="button" variant="ghost" size="icon" class="w-full" aria-label="垂直居中" title="垂直居中" @click="editor.align('middle')"><AlignCenterHorizontal aria-hidden="true" /></Button>
            <Button type="button" variant="ghost" size="icon" class="w-full" aria-label="靠下" title="靠下" @click="editor.align('bottom')"><AlignEndHorizontal aria-hidden="true" /></Button>
          </div>
        </fieldset>
        <p class="text-xs leading-relaxed text-muted-foreground">对齐后若会超出设计区域，图层保持原位置不动。</p>
        </div>
      </div>
      <div v-if="!mobile" class="border-t border-border bg-card px-4 py-3">
        <Button type="button" data-testid="apply-properties" aria-live="polite" variant="ghost" class="w-full"
          :class="editor.draftError ? 'text-destructive' : editing ? 'bg-foreground text-background hover:bg-foreground/90 hover:text-background' : 'bg-muted text-muted-foreground'"
          :aria-disabled="!editing || !!editor.draftError" @mousedown.prevent @click="done">
          <Check v-if="!editing" aria-hidden="true" :class="{ 'text-green-700': justApplied }" />
          {{ editor.draftError ? '请修正属性' : editing ? '应用属性' : '已应用' }}
        </Button>
      </div>
    </form>
  </aside>
</template>
