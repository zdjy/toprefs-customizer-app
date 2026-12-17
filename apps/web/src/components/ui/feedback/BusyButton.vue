<script setup lang="ts">
import { Button } from '@/components/ui/button'
import type { ButtonVariants } from '@/components/ui/button'

defineProps<{ busy: boolean; pending: string; disabled?: boolean; variant?: ButtonVariants['variant'] }>()
</script>

<template>
  <Button :variant="variant" :disabled="busy || disabled" :aria-busy="busy" class="inline-grid grid-cols-1">
    <span class="col-start-1 row-start-1 flex items-center justify-center gap-2" :class="{ invisible: busy }"><slot /></span>
    <span v-if="busy" class="col-start-1 row-start-1">{{ pending }}</span>
  </Button>
</template>
