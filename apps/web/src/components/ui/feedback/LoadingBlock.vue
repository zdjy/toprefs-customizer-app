<script setup lang="ts">
import { ref, watch } from 'vue'

// Reserve space immediately; only paint placeholders on a perceptible wait.
const props = withDefaults(defineProps<{
  busy: boolean
  label?: string
  rows?: number
  delay?: number
}>(), { rows: 3, delay: 150 })
const visible = ref(false)
watch(() => props.busy, (busy, _, cleanup) => {
  visible.value = false
  if (!busy) return
  const timer = setTimeout(() => { visible.value = true }, props.delay)
  cleanup(() => clearTimeout(timer))
}, { immediate: true })
</script>

<template>
  <div v-if="busy" data-slot="loading-block">
    <span v-if="label" role="status" class="sr-only">{{ label }}</span>
    <div aria-busy="true">
      <div aria-hidden="true" :class="{ invisible: !visible }">
        <slot>
          <div class="grid gap-4 py-3">
            <div v-for="row in rows" :key="row" class="flex items-center gap-5 py-1">
              <span class="h-4 w-24 rounded-sm bg-muted" />
              <span class="h-4 w-2/5 rounded-sm bg-muted" />
            </div>
          </div>
        </slot>
      </div>
    </div>
  </div>
</template>
