<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { RouterLink, type RouteLocationRaw } from 'vue-router'
import { AlertTriangle, Loader2, RotateCw } from 'lucide-vue-next'
import { ApiRequestError } from '@/api/client'
import { retryThumbnail, thumbnail } from '@/api/designs/thumbnail'
import { Button } from '@/components/ui/button'

const props = defineProps<{
  version?: number
  owner: string
  id: string
  revision: number
  image: string
  name: string
  plinth?: boolean
  compact?: boolean
  externalRetry?: boolean
  listed?: boolean
  to?: RouteLocationRaw
}>()
const emit = defineEmits<{
  denied: [owner: string]
  preview: [url: string]
  status: [state: { canRetry: boolean; caption: string; rendering: boolean }]
}>()
const imageUrl = ref('')
const caption = ref('商品图占位')
const retryCount = ref(0)
const canRetry = ref(false)
const rendering = ref(false)

const openLabel = computed(() => `打开作品：${props.name}`)

function retry() {
  retryCount.value++
}

defineExpose({ retry })

watch(
  [canRetry, caption, rendering, imageUrl],
  () => {
    emit('status', {
      canRetry: canRetry.value && !imageUrl.value,
      caption: imageUrl.value ? '' : caption.value,
      rendering: rendering.value && !imageUrl.value,
    })
  },
  { immediate: true },
)

function releaseImage() {
  if (imageUrl.value) URL.revokeObjectURL(imageUrl.value)
  imageUrl.value = ''
  emit('preview', '')
}

function imageFailed(event: Event) {
  // An error from a replaced image must not clear the current revision.
  if ((event.target as HTMLImageElement).src !== imageUrl.value) return
  releaseImage()
  rendering.value = false
  canRetry.value = true
  caption.value = '缩略图暂不可用，商品图占位'
}

watch(
  [() => props.owner, () => props.id, () => props.revision, () => props.version, retryCount] as const,
  async ([owner, id, revision, version, attemptId], previous, cleanup) => {
    const controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(30_000)])
    let current = true
    cleanup(() => {
      current = false
      controller.abort()
      releaseImage()
    })
    canRetry.value = false
    rendering.value = Boolean(owner)
    caption.value = owner ? '缩略图生成中 · 作品已保存' : '正在确认账号，商品图占位'
    if (!owner) return
    try {
      // 只有用户按下重试才提交任务；切换作品、授权版本或账号只读当前修订。
      if (attemptId && attemptId !== previous[4]) await retryThumbnail(owner, id, revision, signal)
      // 最多等待 30 秒或读取 16 次。

      for (let attempt = 0; attempt < 16 && !signal.aborted; attempt++) {
        const image = await thumbnail(owner, id, revision, signal, version)
        if (!current || signal.aborted) break
        if (image) {
          rendering.value = false
          const url = URL.createObjectURL(image)
          imageUrl.value = url
          emit('preview', url)
          return
        }
        await new Promise<void>(resolve => {
          const finish = () => {
            clearTimeout(timer)
            signal.removeEventListener('abort', finish)
            resolve()
          }
          const timer = setTimeout(finish, 2000)
          signal.addEventListener('abort', finish, { once: true })
          if (signal.aborted) finish()
        })
      }
      if (current) {
        rendering.value = false
        canRetry.value = true
        caption.value = '缩略图尚未就绪，商品图占位'
      }
    } catch (error) {
      if (!current) return
      rendering.value = false
      caption.value =
        error instanceof ApiRequestError && error.status === 404
          ? '暂无作品缩略图，商品图占位'
          : '缩略图暂不可用，商品图占位'
      if (error instanceof ApiRequestError && (error.status === 401 || error.status === 403)) emit('denied', owner)
      else canRetry.value = true
    }
  },
  { immediate: true, flush: 'sync' },
)
</script>

<template>
  <figure
    v-if="compact"
    class="studio-plinth-mini relative size-15 shrink-0 overflow-hidden rounded-lg border border-border"
    :title="!imageUrl ? caption : undefined"
  >
    <component
      :is="to ? RouterLink : 'div'"
      :to="to"
      :tabindex="to ? -1 : undefined"
      :aria-label="to ? openLabel : undefined"
      class="grid size-full place-items-center p-1"
    >
      <img
        v-if="imageUrl"
        :src="imageUrl"
        :alt="name + '的作品缩略图'"
        data-testid="design-thumbnail"
        width="512"
        height="512"
        class="studio-artwork size-full object-contain"
        @error="imageFailed"
      />
      <img
        v-else
        :src="image"
        alt=""
        width="400"
        height="400"
        loading="lazy"
        class="studio-artwork size-full object-contain opacity-45"
      />
    </component>
    <span v-if="!imageUrl" class="sr-only">{{ caption }}</span>
    <Button
      v-if="canRetry && !externalRetry && owner && version == null"
      type="button"
      variant="outline"
      size="icon"
      :aria-label="'重试缩略图：' + name"
      :title="caption + '（点击重试）'"
      class="absolute right-0.5 bottom-0.5 z-10 size-11 rounded-md bg-card/95 sm:size-7"
      @click="retryCount++"
    >
      <RotateCw class="size-3.5" aria-hidden="true" />
    </Button>
  </figure>

  <figure
    v-else-if="plinth"
    class="studio-plinth relative aspect-4/3 overflow-hidden rounded-t-[11px] border-b border-border/80"
  >
    <span
      v-if="listed === false"
      class="pointer-events-none absolute top-2.5 left-2.5 z-10 inline-flex items-center gap-1 rounded-md border border-warn-border bg-warn-soft px-2 py-0.5 text-xs font-semibold leading-tight text-warn"
    >
      <AlertTriangle class="size-3.5 shrink-0" aria-hidden="true" />
      商品已下架
    </span>
    <component
      :is="to ? RouterLink : 'div'"
      :to="to"
      :tabindex="to ? -1 : undefined"
      :aria-label="to ? openLabel : undefined"
      class="grid size-full place-items-center p-2.5 sm:p-4"
    >
      <img
        v-if="imageUrl"
        :src="imageUrl"
        :alt="name + '的作品缩略图'"
        data-testid="design-thumbnail"
        width="512"
        height="512"
        class="studio-artwork size-full object-contain"
        @error="imageFailed"
      />
      <img
        v-else
        :src="image"
        alt=""
        width="400"
        height="400"
        loading="lazy"
        class="studio-artwork size-full object-contain opacity-45"
      />
    </component>
    <figcaption
      v-if="!imageUrl"
      class="pointer-events-none absolute right-2 bottom-2 left-2 z-10 flex items-center gap-1.5 rounded-lg border border-border bg-card/95 px-2.5 py-1 text-xs leading-snug text-secondary-foreground"
    >
      <Loader2 v-if="rendering" class="size-3.5 shrink-0 motion-safe:animate-spin" aria-hidden="true" />
      <AlertTriangle v-else class="size-3.5 shrink-0 text-warn" aria-hidden="true" />
      <span class="min-w-0 truncate">{{ caption }}</span>
    </figcaption>
    <Button
      v-if="canRetry && owner && version == null"
      type="button"
      variant="outline"
      size="icon"
      :aria-label="'重试缩略图：' + name"
      :title="'重试缩略图：' + name"
      class="absolute top-2 right-2 z-20 size-11 rounded-lg bg-card/95 shadow-xs sm:size-9"
      @click="retryCount++"
    >
      <RotateCw class="size-4" aria-hidden="true" />
    </Button>
  </figure>

  <figure v-else class="studio-plinth relative overflow-hidden rounded-lg border border-border">
    <img v-if="imageUrl" :src="imageUrl" :alt="name + '的作品缩略图'" data-testid="design-thumbnail" width="512" height="512" class="aspect-square w-full object-contain" @error="imageFailed" />
    <template v-else>
      <img :src="image" alt="" width="400" height="400" loading="lazy" class="aspect-square w-full object-contain opacity-45" />
      <figcaption class="absolute bottom-2 left-2 right-2 rounded-sm border border-border bg-card/95 px-2 py-1 text-xs text-secondary-foreground">{{ caption }}</figcaption>
    </template>
    <Button v-if="canRetry && owner && version == null" type="button" variant="outline" size="icon"
      :aria-label="'重试缩略图：' + name" :title="'重试缩略图：' + name"
      class="absolute right-2 top-2 size-11" @click="retryCount++">
      <RotateCw aria-hidden="true" />
    </Button>
  </figure>
</template>
