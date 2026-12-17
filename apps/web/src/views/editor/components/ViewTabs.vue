<script setup lang="ts">
import { Button } from '@/components/ui/button'
import { Eye, SquarePen } from 'lucide-vue-next'

// 「编辑 / 平面效果」分段控件；窄屏放在工具条，桌面放在画布标签行。
defineProps<{ modelValue: 'edit' | 'preview' }>()
const emit = defineEmits<{ 'update:modelValue': [value: 'edit' | 'preview'] }>()
</script>

<template>
  <div class="flex shrink-0 gap-0.5 rounded-lg bg-muted p-0.5" role="group" aria-label="编辑或效果">
    <Button variant="ghost" :aria-pressed="modelValue === 'edit'" @click="emit('update:modelValue', 'edit')">
      <SquarePen aria-hidden="true" /><span class="max-lg:sr-only">编辑</span>
    </Button>
    <Button variant="ghost" :aria-pressed="modelValue === 'preview'" @click="emit('update:modelValue', 'preview')">
      <Eye aria-hidden="true" /><span class="max-lg:sr-only">平面效果</span>
    </Button>
  </div>
</template>
