<script setup lang="ts">
import { ref, watch, onMounted, onBeforeUnmount } from 'vue'
import { CheckCircle2, Info, X } from 'lucide-vue-next'
import { Button } from '@/components/ui/button'
import { useNoticeChannel } from './notice'

const { current, dismiss } = useNoticeChannel()
const hovering = ref(false)
const focused = ref(false)
const target = ref<HTMLElement>()
const notice = ref<HTMLElement>()
watch(notice, (element, _, cleanup) => {
  const viewport = window.visualViewport
  if (!element || !viewport) return
  const position = () => {
    const covered = Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop)
    element.style.marginBottom = covered + 'px'
  }
  position()
  viewport.addEventListener('resize', position)
  viewport.addEventListener('scroll', position)
  cleanup(() => {
    viewport.removeEventListener('resize', position)
    viewport.removeEventListener('scroll', position)
  })
}, { flush: 'post' })
// A native modal is above document.body. Display feedback inside that layer.
function syncLayer() {
  const layers = document.querySelectorAll<HTMLDialogElement>('dialog:modal')
  target.value = layers.item(layers.length - 1) ?? document.body
}
const observer = new MutationObserver(syncLayer)
onMounted(syncLayer)
watch(current, item => {
  observer.disconnect()
  if (!item) return
  syncLayer()
  observer.observe(document.body, { attributes: true, attributeFilter: ['open'], subtree: true, childList: true })
})
onBeforeUnmount(() => observer.disconnect())
watch(current, () => {
  hovering.value = false
  focused.value = false
})
watch([current, hovering, focused], ([item, hover, focus], _, cleanup) => {
  if (!item || item.action || hover || focus) return
  const timer = setTimeout(dismiss, 4500)
  cleanup(() => clearTimeout(timer))
})
function retire(element: Element) {
  element.setAttribute('inert', '')
  element.setAttribute('aria-hidden', 'true')
  for (const button of element.querySelectorAll('button')) button.disabled = true
}
function act() {
  const action = current.value?.action
  dismiss()
  action?.run()
}
</script>

<template>
  <Teleport v-if="target" :to="target">
    <Transition name="feedback" @before-leave="retire">
      <div v-if="current" ref="notice" :key="current.key" data-slot="notice"
        class="fixed inset-x-3 bottom-[calc(1rem+env(safe-area-inset-bottom))] z-50 flex items-center gap-2 rounded-md border bg-card px-3 py-2 text-sm text-card-foreground shadow-lg sm:left-auto sm:right-5 sm:max-w-sm"
        @mouseenter="hovering = true" @mouseleave="hovering = false" @focusin="focused = true" @focusout="focused = false">
        <Info v-if="current.action" class="size-5 shrink-0" aria-hidden="true" />
        <CheckCircle2 v-else class="size-5 shrink-0 text-emerald-700" aria-hidden="true" />
        <span role="status" class="min-w-0 flex-1 wrap-anywhere">{{ current.text }}</span>
        <Button v-if="current.action" type="button" variant="ghost" @click="act">{{ current.action.label }}</Button>
        <Button type="button" variant="ghost" size="icon" aria-label="关闭提示" title="关闭提示" @click="dismiss"><X aria-hidden="true" /></Button>
      </div>
    </Transition>
  </Teleport>
</template>
