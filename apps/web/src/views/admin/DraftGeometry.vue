<script setup lang="ts">
import type { DraftPurpose, ProductDraft } from '@toprefs-customizer/contracts'
import type { DesignRegion } from '@toprefs-customizer/design-core'
import { computed, ref } from 'vue'
import { Button } from '@/components/ui/button'

const props = defineProps<{ form: ProductDraft; saved: boolean }>()
const emit = defineEmits<{ upload: [purpose: DraftPurpose, target: string, file: File] }>()
const slots = computed(() => {
  const items: { purpose: DraftPurpose; target: string; label: string }[] = [{ purpose: 'palette', target: 'product', label: '配色辅助图' }]
  for (const face of props.form.faces) {
    items.push({ purpose: 'template', target: face.id, label: face.name + ' · 模板底图' },
      { purpose: 'preview', target: face.id, label: face.name + ' · 预览素材' })
    for (const region of face.regions) items.push({ purpose: 'region', target: region.id, label: face.name + ' · ' + region.name + ' · 区域素材' })
  }
  return items
})
const selection = ref(1)
function choose(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  const slot = slots.value[selection.value]
  if (file && slot) emit('upload', slot.purpose, slot.target, file)
  input.value = ''
}
function resize(region: DesignRegion, dimension: 'widthMm' | 'heightMm', value: number) {
  if (value > 0 && region[dimension] > 0) {
    const axis = dimension === 'widthMm' ? 'x' : 'y'
    for (const point of region.polygon) point[axis] = Math.min(value, Number((point[axis] / region[dimension] * value).toFixed(6)))
  }
  region[dimension] = value
}
</script>

<template>
  <div class="space-y-4 text-sm [&_input]:min-h-11 [&_input]:w-full [&_input]:min-w-0 [&_input]:rounded-md [&_input]:border [&_input]:border-border-strong [&_input]:px-2 [&_label]:grid [&_label]:min-w-0 [&_label]:gap-1">
    <div class="space-y-2">
      <h3 class="font-semibold">商品配色</h3>
      <div class="flex flex-wrap gap-2">
        <label v-for="(_, index) in form.palette" :key="index" class="w-16">
          <span class="sr-only">配色 {{ index + 1 }}</span><input v-model="form.palette[index]" type="color" />
        </label>
        <Button variant="outline" :disabled="form.palette.length >= 12" @click="form.palette.push(form.palette[0])">添加颜色</Button>
        <Button variant="ghost" :disabled="form.palette.length <= 1" @click="form.palette.pop()">移除末色</Button>
      </div>
    </div>
    <div class="grid items-start gap-4 lg:grid-cols-2">
      <div v-for="(face, faceIndex) in form.faces" :key="face.id" class="min-w-0 space-y-3 rounded-lg border border-border p-3">
        <label>设计面 {{ faceIndex + 1 }}<input v-model="face.name" maxlength="100" /></label>
        <div v-for="(region, regionIndex) in face.regions" :key="region.id" class="space-y-2 border-t border-border pt-3">
          <div class="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <label class="col-span-2">区域 {{ regionIndex + 1 }}<input v-model="region.name" maxlength="100" /></label>
            <label v-for="dim in (['widthMm', 'heightMm'] as const)" :key="dim">{{ dim === 'widthMm' ? '宽' : '高' }}（毫米）
              <input type="number" min="0.01" max="200" step="any" :value="region[dim]" @change="resize(region, dim, ($event.target as HTMLInputElement).valueAsNumber)" />
            </label>
          </div>
          <details>
            <summary class="min-h-11 cursor-pointer py-3 font-medium">编辑轮廓 · {{ region.polygon.length }} 个点</summary>
            <div v-for="(point, index) in region.polygon" :key="index" class="mb-2 grid grid-cols-3 items-end gap-2">
              <label>点 {{ index + 1 }} X<input v-model.number="point.x" type="number" step="any" min="0" :max="region.widthMm" /></label>
              <label>Y<input v-model.number="point.y" type="number" step="any" min="0" :max="region.heightMm" /></label>
              <Button variant="ghost" :disabled="region.polygon.length <= 3" @click="region.polygon.splice(index, 1)">移除</Button>
            </div>
            <Button variant="outline" :disabled="region.polygon.length >= 32" @click="region.polygon.push({ x: 0, y: 0 })">添加轮廓点</Button>
          </details>
        </div>
      </div>
    </div>
    <h3 class="font-semibold">私有素材</h3>
    <p class="text-muted-foreground">{{ saved ? '选择用途后上传，保存草稿后生效。静态 PNG、JPEG 或 WebP，最大 10 MB，最长边 4096 像素。' : '请先保存草稿，再上传素材。' }}</p>
    <div v-if="saved" class="grid gap-3 sm:grid-cols-2">
      <label>素材用途<select v-model="selection" class="min-h-11 min-w-0 max-w-full rounded-md border border-border-strong bg-card px-2">
        <option v-for="(slot, index) in slots" :key="index" :value="index">{{ slot.label }}</option>
      </select></label>
      <label>上传素材<input type="file" accept="image/png,image/jpeg,image/webp" class="py-2" @change="choose" /></label>
    </div>
    <div v-for="(asset, index) in form.assets" :key="asset.id" class="flex flex-wrap items-center gap-2">
      <span class="break-all">{{ slots.find(slot => slot.target === asset.target && slot.purpose === asset.purpose)?.label }} · {{ asset.digest.slice(0, 12) }}</span>
      <Button variant="ghost" @click="form.assets.splice(index, 1)">移除引用</Button>
    </div>
  </div>
</template>
