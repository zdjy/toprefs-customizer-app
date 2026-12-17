<script setup lang="ts" generic="T extends string">
import { nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { Button } from '@/components/ui/button'

const props = defineProps<{ label: string; items: readonly T[]; compact: boolean; disabled?: boolean }>()
const emit = defineEmits<{ select: [value: T, trigger: HTMLElement] }>()
const trigger = ref<InstanceType<typeof Button>>()
const sheet = ref<HTMLDialogElement>()
const panel = ref<HTMLElement>()
const expanded = ref(false)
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
  expanded.value = true
  await nextTick()
  if (!panel.value || !expanded.value) return
  document.addEventListener('pointerdown', closeOutside)
  document.addEventListener('focusin', closeOutside)
  document.addEventListener('keydown', escape)
  panel.value.querySelector('button')?.focus({ preventScroll: true })
}
function close() {
  stopListening()
  expanded.value = false
  sheet.value?.close()
}
watch([() => props.compact, () => props.disabled], close)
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
    <Button ref="trigger" type="button" variant="outline" :class="{ 'size-11 border-transparent': compact }" :aria-label="label" :title="label"
      aria-haspopup="dialog" :aria-expanded="compact ? undefined : expanded" :disabled="disabled" @click="toggle"><slot name="trigger">{{ label }}</slot></Button>
    <dialog v-if="compact" ref="sheet" :aria-label="label" data-layer="sheet"
      class="fixed inset-x-0 top-auto bottom-0 m-0 max-h-[85dvh] w-full max-w-none overflow-y-auto rounded-t-2xl bg-card p-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] text-card-foreground backdrop:bg-black/40">
      <h2 class="px-3 py-2 font-semibold">{{ label }}</h2>
      <Button v-for="item in items" :key="item" type="button" variant="ghost" class="min-h-12 w-full justify-start" @click="choose(item)"><slot :item="item">{{ item }}</slot></Button>
      <Button type="button" variant="outline" class="mt-2 min-h-11 w-full" @click="close">取消</Button>
    </dialog>
    <Transition v-else name="feedback" @before-leave="retirePanel">
      <div v-if="expanded" ref="panel" role="dialog" :aria-label="label"
        class="absolute right-0 top-full z-50 mt-1 grid max-h-[70dvh] min-w-44 gap-1 overflow-auto rounded-md border bg-popover p-1 text-popover-foreground shadow-lg">
        <Button v-for="item in items" :key="item" type="button" variant="ghost" class="justify-start" @click="choose(item)"><slot :item="item">{{ item }}</slot></Button>
      </div>
    </Transition>
  </div>
</template>
