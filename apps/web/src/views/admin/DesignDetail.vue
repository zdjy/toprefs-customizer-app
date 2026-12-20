<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from 'vue'
import { AlertTriangle, ArrowLeft, FileDown, ImageDown, Layers, Shield } from 'lucide-vue-next'
import type { adminDesign, Operator } from '@/api/admin'
import { Button } from '@/components/ui/button'
import DesignThumbnail from '../DesignThumbnail.vue'

type AdminDesignDetail = Awaited<ReturnType<typeof adminDesign>>

const props = defineProps<{
  user: Operator
  design: AdminDesignDetail
  loading: boolean
}>()

const emit = defineEmits<{
  back: []
  denied: []
  download: [kind: 'effect' | 'production']
}>()

const backButton = ref<{ $el?: HTMLElement }>()
const totalLayers = computed(() => props.design.regions.reduce((sum, count) => sum + count, 0))
const specText = computed(() => (props.design.label ? `${props.design.name} · ${props.design.label}` : props.design.name))

onMounted(() => {
  void nextTick(() => {
    const target = backButton.value?.$el
    if (target instanceof HTMLElement) target.focus({ preventScroll: true })
  })
})
</script>

<template>
  <div class="space-y-4">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <Button ref="backButton" type="button" variant="outline" class="min-h-11 bg-card" :disabled="loading" @click="emit('back')">
        <ArrowLeft aria-hidden="true" />
        返回客户设计
      </Button>
      <span class="inline-flex items-center gap-1.5 rounded-md border border-border bg-card px-2.5 py-1.5 text-xs font-medium text-secondary-foreground tabular-nums">
        <Shield class="size-3.5 text-muted-foreground" aria-hidden="true" />
        练习账号 {{ design.account }} · 只读
      </span>
    </div>

    <article class="admin-surface grid gap-6 rounded-xl border border-border bg-card p-4 md:grid-cols-[minmax(0,26rem)_minmax(0,1fr)] md:p-6">
      <div class="w-full self-start">
        <DesignThumbnail
          :id="design.id"
          :owner="user.owner"
          :version="user.version"
          :revision="design.revision"
          :image="design.image"
          :name="design.designName"
          :listed="design.listed"
          plinth
          class="rounded-lg border border-border"
          @denied="emit('denied')"
        />
      </div>

      <div class="flex min-w-0 flex-col justify-between gap-6">
        <div class="space-y-5">
          <header class="space-y-1.5">
            <h2 class="break-words text-xl font-bold tracking-tight text-foreground">{{ design.designName }}</h2>
            <p class="break-words text-sm text-secondary-foreground">{{ specText }}</p>
          </header>

          <div
            v-if="!design.listed"
            role="status"
            class="flex items-start gap-2.5 rounded-lg border border-warn-border bg-warn-soft px-3.5 py-2.5 text-sm text-warn"
          >
            <AlertTriangle class="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span>商品已下架，下载前请确认保存版本。</span>
          </div>

          <dl class="grid grid-cols-2 gap-x-6 gap-y-4 border-y border-border py-4 text-sm">
            <div class="space-y-0.5">
              <dt class="text-xs text-muted-foreground">保存版本</dt>
              <dd class="font-medium text-foreground tabular-nums">已保存的第 {{ design.revision }} 版</dd>
            </div>
            <div class="space-y-0.5">
              <dt class="text-xs text-muted-foreground">最近更新</dt>
              <dd class="font-medium text-foreground tabular-nums">{{ design.time }}</dd>
            </div>
            <div class="space-y-0.5">
              <dt class="text-xs text-muted-foreground">设计区域</dt>
              <dd class="font-medium text-foreground tabular-nums">{{ design.regions.length }} 个区域</dd>
            </div>
            <div class="space-y-0.5">
              <dt class="text-xs text-muted-foreground">图层构成</dt>
              <dd class="inline-flex items-center gap-1.5 font-medium text-foreground tabular-nums">
                <Layers class="size-3.5 text-muted-foreground" aria-hidden="true" />
                {{ totalLayers }} 个图层
              </dd>
            </div>
          </dl>
          <div v-if="design.issues.length" class="rounded-lg border border-warn-border bg-warn-soft p-3 text-sm text-warn">
            <h3 class="font-semibold">按当前上限复制时需修正，原设计保持不变</h3>
            <ul class="mt-2 list-disc space-y-1 pl-5">
              <li v-for="(issue, index) in design.issues" :key="index">{{ issue }}</li>
            </ul>
          </div>
        </div>

        <div class="space-y-3">
          <div class="flex flex-wrap gap-3">
            <Button type="button" class="min-h-11 px-4" @click="emit('download', 'effect')">
              <ImageDown aria-hidden="true" />
              下载效果图
            </Button>
            <Button type="button" variant="outline" class="min-h-11 bg-card px-4" @click="emit('download', 'production')">
              <FileDown aria-hidden="true" />
              下载制版资料
            </Button>
          </div>
          <p class="text-xs leading-relaxed text-muted-foreground">
            制版资料供人工审稿制版，生产前需校色或打样。后台下载仅读取当前所选修订，不会修改客户设计。
          </p>
        </div>
      </div>
    </article>
  </div>
</template>
