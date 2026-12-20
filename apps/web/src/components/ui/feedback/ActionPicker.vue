<script setup lang="ts" generic="T extends string">
import { nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { Button } from '@/components/ui/button'

const props = defineProps<{ label: string; items: readonly T[]; compact: boolean; disabled?: boolean }>()
const emit = defineEmits<{ select: [value: T, trigger: HTMLElement] }>()
const trigger = ref<InstanceType<typeof Button>>()
const sheet = ref<HTMLDialogElement>()
const panel = ref<HTMLElement>()
const expanded = ref(false)
const openUp = ref(false)
const alignLeft = ref(false)
function closeOutside(event: Event) {
  if (!(event.target instanceof Node)) return
  if (panel.value?.contains(event.target) || trigger.value?.$el.contains(event.target)) return
  close()
}
function escape(event: KeyboardEvent) {
  if (event.key !== 'Escape') return
  event.preventDefault()
  close()
  trigger.value?.$el.focus({ preventScroll: true })
}
function stopListening() {
  document.removeEventListener('pointerdown', closeOutside)
  document.removeEventListener('focusin', closeOutside)
  document.removeEventListener('keydown', escape)
}
onBeforeUnmount(stopListening)
async function toggle() {
  if (props.compact) {
    sheet.value?.showModal()
    return
  }
  if (expanded.value) return close()
  const rect = trigger.value?.$el instanceof HTMLElement ? trigger.value.$el.getBoundingClientRect() : null
  const estimatedHeight = Math.min(window.innerHeight * 0.7, props.items.length * 60 + 24)
  const spaceBelow = rect ? window.innerHeight - rect.bottom : estimatedHeight
  const spaceAbove = rect ? rect.top : 0
  openUp.value = Boolean(rect && spaceBelow < estimatedHeight + 16 && spaceAbove > spaceBelow)
  alignLeft.value = Boolean(rect && rect.right < 224 && window.innerWidth - rect.left >= 224)
  expanded.value = true
  await nextTick()
  if (!panel.value || !expanded.value) return
  document.addEventListener('pointerdown', closeOutside)
  document.addEventListener('focusin', closeOutside)
  document.addEventListener('keydown', escape)
  panel.value.querySelector('button')?.focus({ preventScroll: true })
}
function close(restoreFocus = false) {
  stopListening()
  expanded.value = false
  openUp.value = false
  alignLeft.value = false
  sheet.value?.close()
  if (restoreFocus) trigger.value?.$el.focus({ preventScroll: true })
}
watch([() => props.compact, () => props.disabled], () => close(false))
// The next dialog can open before the popover finishes fading out.
function retirePanel(element: Element) {
  if (!(element instanceof HTMLElement)) return
  element.inert = true
  element.setAttribute('aria-hidden', 'true')
}
async function choose(item: T) {
  close()
  await nextTick()
  const button = trigger.value?.$el
  if (!(button instanceof HTMLElement) || !button.isConnected || props.disabled) return
  button.focus({ preventScroll: true })
  emit('select', item, button)
}
</script>

<template>
  <div class="relative">
    <Button ref="trigger" type="button" variant="outline" :class="{ 'size-11': compact }" :aria-label="label" :title="label"
      aria-haspopup="dialog" :aria-expanded="compact ? undefined : expanded" :disabled="disabled" @click="toggle"><slot name="trigger">{{ label }}</slot></Button>
    <dialog v-if="compact" ref="sheet" :aria-label="label" data-layer="sheet"
      class="fixed inset-x-0 top-auto bottom-0 m-0 max-h-[85dvh] w-full max-w-none overflow-y-auto rounded-t-2xl bg-card p-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] text-card-foreground backdrop:bg-black/40"
      @click.self="close(true)" @cancel.prevent="close(true)">
      <div class="mx-auto mb-2.5 h-1 w-9 rounded-full bg-border-strong" aria-hidden="true" />
      <slot name="header">
        <h2 class="px-3 py-2 font-semibold">{{ label }}</h2>
      </slot>
      <Button v-for="item in items" :key="item" type="button" variant="ghost" :aria-label="item" class="min-h-12 w-full justify-start" @click="choose(item)"><slot :item="item">{{ item }}</slot></Button>
      <Button type="button" variant="outline" class="mt-2 min-h-11 w-full" @click="close(true)">取消</Button>
    </dialog>
    <Transition v-else name="feedback" @before-leave="retirePanel">
      <div v-if="expanded" ref="panel" role="dialog" :aria-label="label"
        :class="['studio-popover absolute z-50 grid max-h-[70dvh] min-w-52 gap-0.5 overflow-auto rounded-lg border border-border-strong bg-popover p-1.5 text-popover-foreground', alignLeft ? 'left-0' : 'right-0', openUp ? 'bottom-full mb-1.5' : 'top-full mt-1.5']">
        <Button v-for="item in items" :key="item" type="button" variant="ghost" :aria-label="item" class="h-auto min-h-11 w-full justify-start px-2.5 py-2 text-left" @click="choose(item)"><slot :item="item">{{ item }}</slot></Button>
      </div>
    </Transition>
  </div>
</template>
