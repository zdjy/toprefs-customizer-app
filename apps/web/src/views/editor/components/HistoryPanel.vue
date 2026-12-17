<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { History, Redo2, Undo2, X } from 'lucide-vue-next'
import { Button } from '@/components/ui/button'
import { useEditorStore } from '@/stores/editor'
import { describeStep } from '../history-label'

const editor = useEditorStore()
const panel = ref<HTMLDialogElement>()
const steps = ref<HTMLDivElement>()
const expanded = ref(false)
let trigger: HTMLElement | null = null
const rows = computed(() => {
  const regions = new Map<string, string>()
  for (const face of editor.context?.product.faces ?? []) {
    for (const region of face.regions) regions.set(region.id, `${face.name} · ${region.name}`)
  }
  return editor.historySteps.map(step => describeStep(step, regions, editor.objectNumbers))
})

function locateCurrent(): void {
  panel.value?.querySelector('[aria-current="step"]')?.scrollIntoView({ block: 'nearest' })
}
// Move focus before the browser blurs a newly disabled button to the body.
watch(() => editor.undoCount, () => {
  const action = panel.value?.querySelector('footer button:focus')?.getAttribute('data-action')
  if ((action === 'undo' && !editor.undoCount) || (action === 'redo' && !editor.redoCount)) {
    steps.value?.focus({ preventScroll: true })
  }
})
watch(() => editor.undoCount, () => {
  if (expanded.value) locateCurrent()
}, { flush: 'post' })

async function open(event: MouseEvent): Promise<void> {
  if (!editor.confirmPanel() || editor.dragging) return
  trigger = event.currentTarget as HTMLElement
  expanded.value = true
  await nextTick()
  panel.value?.showModal()
  locateCurrent()
}
function close(): void {
  // A native close event can arrive after showModal has reopened this dialog.
  if (panel.value?.open) return
  expanded.value = false
  trigger?.focus({ preventScroll: true })
  trigger = null
}
function touchClose(event: TouchEvent): void {
  // A tap stopping a fling can finish without a click. Suppress click-through
  // only for a single touch released on the close button itself.
  if (event.touches.length || event.changedTouches.length !== 1 || !event.cancelable) return
  const touch = event.changedTouches[0]
  const end = document.elementFromPoint(touch.clientX, touch.clientY)
  if (!(event.currentTarget instanceof HTMLElement) || !event.currentTarget.contains(end)) return
  event.preventDefault()
  panel.value?.close()
}

function shortcut(event: KeyboardEvent): void {
  if (event.isComposing || !(event.ctrlKey || event.metaKey)) return
  const key = event.key.toLowerCase()
  if (key !== 'z' && key !== 'y') return
  event.preventDefault()
  editor.travel(key === 'y' || event.shiftKey ? 'redo' : 'undo')
}
</script>

<template>
  <Button variant="ghost" title="操作记录" aria-label="操作记录" aria-haspopup="dialog" :aria-expanded="expanded" data-testid="history-trigger" @click="open">
    <History aria-hidden="true" /><span class="max-lg:sr-only">操作记录</span>
  </Button>
  <Teleport to="body">
    <dialog ref="panel" data-layer="sheet" aria-labelledby="history-heading" class="fixed inset-x-0 top-auto bottom-0 mx-auto mb-0 max-h-[85dvh] w-full max-w-none overflow-hidden rounded-t-2xl border border-border bg-card text-card-foreground shadow-xl backdrop:bg-black/25 lg:inset-x-auto lg:bottom-20 lg:left-[calc(var(--panel-left)+1rem)] lg:max-h-[calc(100dvh-7rem)] lg:w-96 lg:rounded-xl lg:backdrop:bg-transparent" @close="close" @keydown.stop="shortcut" @click.self="panel?.close()">
      <div v-if="expanded" class="flex max-h-[min(85dvh,32rem)] flex-col lg:max-h-[min(calc(100dvh-7rem),32rem)]">
        <header class="flex items-center gap-2 border-b border-border py-1 pr-2 pl-4">
          <h2 id="history-heading" class="text-sm font-semibold">操作记录</h2>
          <span class="text-xs tabular-nums text-muted-foreground" aria-live="polite">已应用 {{ editor.undoCount }} / {{ rows.length }} 步</span>
          <Button variant="ghost" size="icon" class="ml-auto" aria-label="关闭操作记录" title="关闭操作记录" autofocus @touchend="touchClose" @click="panel?.close()"><X aria-hidden="true" /></Button>
        </header>
        <div ref="steps" class="min-h-0 overflow-y-auto overscroll-contain p-2" tabindex="0" aria-label="操作步骤">
          <p v-if="!rows.length" class="py-8 text-center text-sm text-muted-foreground">暂无操作记录</p>
          <p v-else-if="!editor.undoCount" aria-current="step" class="rounded-lg bg-muted p-3 text-sm font-medium">当前：最早可恢复状态</p>
          <ol>
            <li v-for="(row, index) in rows" :key="index" :aria-current="index + 1 === editor.undoCount ? 'step' : undefined" class="flex items-start gap-2 rounded-lg px-2 py-2.5 text-sm" :class="{ 'bg-muted': index + 1 === editor.undoCount, 'text-muted-foreground': index >= editor.undoCount }">
              <span class="w-5 shrink-0 text-center text-xs leading-5 tabular-nums" :class="index + 1 === editor.undoCount ? 'text-secondary-foreground' : 'text-muted-foreground'">{{ index + 1 }}</span>
              <div class="min-w-0 flex-1 break-words">
                <div class="font-medium">{{ row.title }}</div>
                <div v-if="row.detail" class="mt-0.5 whitespace-pre-wrap text-xs leading-5 tabular-nums">{{ row.detail }}</div>
                <div v-if="row.target" class="mt-0.5 text-xs" :class="index + 1 === editor.undoCount ? 'text-secondary-foreground' : 'text-muted-foreground'">{{ row.target }}</div>
              </div>
              <span v-if="index + 1 === editor.undoCount" class="shrink-0 text-xs font-semibold leading-5 text-primary">当前</span>
              <span v-else class="shrink-0 text-xs leading-5 text-muted-foreground">{{ index < editor.undoCount ? '已应用' : '可重做' }}</span>
            </li>
          </ol>
        </div>
        <footer class="grid grid-cols-2 gap-2 border-t border-border p-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
          <Button variant="outline" data-action="undo" :disabled="!editor.undoCount || editor.readOnly" @click="editor.travel('undo')"><Undo2 aria-hidden="true" />撤销</Button>
          <Button variant="outline" data-action="redo" :disabled="!editor.redoCount || editor.readOnly" @click="editor.travel('redo')"><Redo2 aria-hidden="true" />重做</Button>
        </footer>
      </div>
    </dialog>
  </Teleport>
</template>

