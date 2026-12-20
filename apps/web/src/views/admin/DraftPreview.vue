<script setup lang="ts">
import { computed, ref } from 'vue'
import type { DraftPreview, DraftPurpose } from '@toprefs-customizer/contracts'
import { Button } from '@/components/ui/button'

const props = defineProps<{ data: DraftPreview; urls: Record<string, string> }>()
const draft = computed(() => props.data.draft)
const selected = ref(0)
const color = ref(draft.value.palette[0])
const faces = computed(() => draft.value.display === 'all' ? draft.value.faces : [draft.value.faces[selected.value]])
function image(purpose: DraftPurpose, target: string) {
  const asset = draft.value.assets.find(item => item.purpose === purpose && item.target === target)
  return asset && props.urls[asset.id]
}
</script>

<template>
  <section aria-label="商品预览" class="space-y-4 rounded-lg bg-secondary p-4">
    <h3 class="break-all font-semibold">修订 {{ data.revision }} · {{ draft.name }} · {{ draft.style }}</h3>
    <p class="break-all text-sm">{{ draft.specifications.join(' / ') }} · 练习文字仅用于核对字体与轮廓裁切</p>
    <div class="flex flex-wrap items-center gap-2">
      <img v-if="image('palette', 'product')" alt="配色辅助图" :src="image('palette', 'product')" class="h-16 max-w-full object-contain" />
      <Button v-for="(value, index) in draft.palette" :key="index" variant="outline" :aria-pressed="color === value" @click="color = value">
        <svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="9" :fill="value" stroke="currentColor" /></svg>{{ value }}
      </Button>
    </div>
    <div v-if="draft.display === 'single'" class="flex flex-wrap gap-2">
      <Button v-for="(face, index) in draft.faces" :key="face.id" :variant="selected === index ? 'default' : 'outline'" @click="selected = index">{{ face.name }}</Button>
    </div>
    <div class="grid items-start gap-4 lg:grid-cols-2">
      <article v-for="face in faces" :key="face.id" class="min-w-0 space-y-3 rounded-lg bg-card p-4">
        <h4 class="break-all font-semibold">{{ face.name }}</h4>
        <img v-if="image('preview', face.id)" :src="image('preview', face.id)" :alt="face.name + '预览素材'" class="max-h-48 max-w-full object-contain" />
        <figure v-for="region in face.regions" :key="region.id" class="space-y-1">
          <svg :viewBox="[0, 0, region.widthMm, region.heightMm].join(' ')" class="max-h-64 w-full" role="img" :aria-label="face.name + region.name">
            <defs><clipPath :id="'draft-' + region.id"><polygon :points="region.polygon.map(point => [point.x, point.y].join()).join(' ')" /></clipPath></defs>
            <g :clip-path="'url(#draft-' + region.id + ')'">
              <rect width="100%" height="100%" :fill="color" />
              <image v-for="url in [image('template', face.id), image('region', region.id)].filter(Boolean)" :key="url" :href="url" width="100%" height="100%" preserveAspectRatio="xMidYMid slice" />
              <g :transform="'translate(' + region.widthMm * 0.15 + ' ' + region.heightMm * 0.25 + ')'">
                <path v-for="(glyph, index) in data.glyphs" :key="index" :d="glyph.path" :transform="'matrix(' + glyph.matrix.join(' ') + ')'" :fill="glyph.color" />
              </g>
            </g>
            <polygon :points="region.polygon.map(point => [point.x, point.y].join()).join(' ')" fill="none" stroke="currentColor" vector-effect="non-scaling-stroke" stroke-width="2" />
          </svg>
          <figcaption class="break-all text-sm">{{ region.name }} · {{ region.widthMm }} × {{ region.heightMm }} 毫米</figcaption>
        </figure>
      </article>
    </div>
  </section>
</template>
