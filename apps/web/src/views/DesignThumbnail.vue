<script setup lang="ts">
import { ref, watch } from 'vue'
import { RotateCw } from 'lucide-vue-next'
import { ApiRequestError } from '@/api/client'
import { retryThumbnail, thumbnail } from '@/api/designs/thumbnail'
import { Button } from '@/components/ui/button'

const props = defineProps<{ owner: string; id: string; revision: number; image: string; name: string }>()
const emit = defineEmits<{ denied: [owner: string] }>()
const imageUrl = ref('')
const caption = ref('商品图占位')
const retryCount = ref(0)
const canRetry = ref(false)

function releaseImage() {
  if (imageUrl.value) URL.revokeObjectURL(imageUrl.value)
  imageUrl.value = ''
}

function imageFailed(event: Event) {
  // An error from a replaced image must not clear the current revision.
  if ((event.target as HTMLImageElement).src !== imageUrl.value) return
  releaseImage()
  canRetry.value = true
  caption.value = '缩略图暂不可用，商品图占位'
}

watch([() => props.owner, () => props.id, () => props.revision, retryCount] as const,
  async ([owner, id, revision, attemptId], previous, cleanup) => {
  const controller = new AbortController()
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(30_000)])
  let current = true
  cleanup(() => {
    current = false
    controller.abort()
    releaseImage()
  })
  canRetry.value = false
  caption.value = owner ? '缩略图生成中，商品图占位' : '正在确认账号，商品图占位'
  if (!owner) return
  try {
    // 只有用户按下重试才提交任务；切换作品或账号只读当前修订。
    if (attemptId && attemptId !== previous[3]) await retryThumbnail(owner, id, revision, signal)
    // 最多等待 30 秒或读取 16 次。

    for (let attempt = 0; attempt < 16 && !signal.aborted; attempt++) {
      const image = await thumbnail(owner, id, revision, signal)
      if (!current || signal.aborted) break
      if (image) {
        imageUrl.value = URL.createObjectURL(image)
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
      canRetry.value = true
      caption.value = '缩略图尚未就绪，商品图占位'
    }
  } catch (error) {
    if (!current) return
    caption.value = error instanceof ApiRequestError && error.status === 404
      ? '暂无作品缩略图，商品图占位' : '缩略图暂不可用，商品图占位'
    if (error instanceof ApiRequestError && (error.status === 401 || error.status === 403)) emit('denied', owner)
    else canRetry.value = true
  }
}, { immediate: true, flush: 'sync' })
</script>

<template>
  <figure class="relative overflow-hidden rounded-lg bg-secondary">
    <img v-if="imageUrl" :src="imageUrl" :alt="name + '的作品缩略图'" data-testid="design-thumbnail" width="512" height="512" class="aspect-square w-full object-contain" @error="imageFailed" />
    <template v-else>
      <img :src="image" alt="" width="400" height="400" loading="lazy" class="aspect-square w-full object-contain opacity-45" />
      <figcaption class="absolute bottom-2 left-2 right-2 rounded-sm bg-card px-2 py-1 text-xs text-muted-foreground" role="status">{{ caption }}</figcaption>
    </template>
    <Button v-if="canRetry && owner" type="button" variant="outline" size="icon"
      :aria-label="'重试缩略图：' + name" :title="'重试缩略图：' + name"
      class="absolute right-2 top-2 size-11" @click="retryCount++">
      <RotateCw aria-hidden="true" />
    </Button>
  </figure>
</template>
