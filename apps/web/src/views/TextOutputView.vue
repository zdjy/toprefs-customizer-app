<script setup lang="ts">
import { BusyButton, LoadingBlock } from '@/components/ui/feedback'
import { onMounted, ref, watch } from 'vue'
import { countCharacters, layoutDocument, parseDesignDocument, sampleDocument, type OutlineLayout } from '@toprefs-customizer/design-core'
import { fetchSampleFont, generateTextOutput } from '@/api/text-output'
import { Button } from '@/components/ui/button'

const text = ref('鼎裁 Ab12\n号码 08')
const rotation = ref(0)
const flipX = ref(false)
const flipY = ref(false)
const opacity = ref(0.8)
const canvas = ref<HTMLCanvasElement>()
const error = ref('')
const summary = ref('正在读取技术样例字体…')
const busy = ref(false)
let font: Uint8Array | undefined

function document() {
  const value = sampleDocument(text.value)
  Object.assign(value.layers[0], { rotationDeg: rotation.value, flipX: flipX.value, flipY: flipY.value, opacity: opacity.value })
  return parseDesignDocument(value)
}
function draw(layout: OutlineLayout): void {
  const context = canvas.value?.getContext('2d')
  if (!context) throw new Error('浏览器不支持二维画布')
  context.resetTransform()
  context.clearRect(0, 0, 800, 500)
  for (const glyph of layout.glyphs) {
    context.setTransform(...glyph.matrix.map(value => value * 10) as [number, number, number, number, number, number])
    context.fillStyle = glyph.color
    context.globalAlpha = glyph.opacity
    context.fill(new Path2D(glyph.path))
  }
  context.resetTransform()
  context.globalAlpha = 1
}
function preview(): void {
  error.value = ''
  try {
    if (!font) throw new Error('字体尚未就绪，请稍后重试')
    const layout = layoutDocument(document(), font)
    draw(layout)
    summary.value = `${layout.characterCount} 个字符 · 区域 80 × 50 mm · PNG ${layout.widthPx} × ${layout.heightPx} px`
  } catch (cause: unknown) {
    error.value = cause instanceof Error ? cause.message : '排版失败'
    summary.value = '输入未通过检查，画布保留上次合法结果'
  }
}
async function verify(): Promise<void> {
  if (busy.value || !font) return
  busy.value = true
  summary.value = '正在核对当前输入…'
  error.value = ''
  try {
    const snapshot = document()
    const result = await generateTextOutput(snapshot)
    if (!font) throw new Error('字体尚未就绪')
    const local = layoutDocument(snapshot, font)
    if (JSON.stringify(local) !== JSON.stringify(result.layout)) throw new Error('前后端排版结果不一致')
    draw(local)
    summary.value = `前后端轮廓一致 · PNG ${local.widthPx} × ${local.heightPx} px · PDF 80 × 50 mm · 两份文件已生成`
  } catch (cause: unknown) {
    summary.value = '本次核对未完成，画布保留上次结果。'
    error.value = cause instanceof Error ? cause.message : '生成失败，请手动重试'
  } finally {
    busy.value = false
  }
}
watch([text, rotation, flipX, flipY, opacity], () => {
  if (font) summary.value = '输入已更改，请更新画布或重新核对文件。'
})
const loading = ref(true)
async function loadFont() {
  error.value = ''
  loading.value = true
  try {
    font = await fetchSampleFont()
    preview()
  } catch (cause: unknown) {
    error.value = cause instanceof Error ? cause.message : '字体加载失败'
    summary.value = '请重试加载字体。'
  } finally {
    loading.value = false
  }
}
onMounted(loadFont)
</script>

<template>
  <section class="flex flex-col gap-6">
    <div class="flex flex-col gap-2">
      <h1 class="text-2xl font-semibold">文字与尺寸技术检查</h1>
      <p class="text-sm leading-relaxed text-muted-foreground">合成区域与 Noto Sans SC 样例字体，用于核对排版和文件尺寸。当前内容仅在本页内存中保留。</p>
    </div>
    <form class="flex flex-col gap-4" @submit.prevent="preview">
      <label class="flex flex-col gap-2 text-sm" for="sample-text">
        样例文字（{{ countCharacters(text) }} / 100）
        <textarea id="sample-text" v-model="text" :disabled="busy" rows="3" class="w-full rounded-md border border-input bg-background px-3 py-2" />
      </label>
      <fieldset class="flex flex-wrap items-center gap-4 text-sm" :disabled="busy">
        <legend class="mb-2 font-medium">图文变换</legend>
        <label class="flex items-center gap-2">旋转角度 <input v-model.number="rotation" aria-label="旋转角度" type="number" min="-180" max="180" class="w-20 rounded-md border border-input px-2 py-1" /></label>
        <label class="flex items-center gap-2"><input v-model="flipX" type="checkbox" />水平翻转</label>
        <label class="flex items-center gap-2"><input v-model="flipY" type="checkbox" />垂直翻转</label>
        <label class="flex items-center gap-2">透明度 <input v-model.number="opacity" aria-label="透明度" type="number" min="0" max="1" step="0.1" class="w-20 rounded-md border border-input px-2 py-1" /></label>
      </fieldset>
      <div class="flex flex-wrap gap-3">
        <Button type="submit" variant="outline" :disabled="busy || loading || !font">更新画布</Button>
        <BusyButton type="button" :busy="busy" :disabled="loading || !font" pending="正在生成文件…" @click="verify">核对 PNG 与 PDF</BusyButton>
        <Button v-if="!loading && !font" variant="outline" type="button" @click="loadFont">重试加载字体</Button>
      </div>
    </form>
    <p v-if="error" role="alert" class="text-sm text-destructive">{{ error }}</p>
    <figure class="flex flex-col gap-3">
      <LoadingBlock :busy="loading"><div class="aspect-[8/5] rounded-md bg-muted" /></LoadingBlock>
      <canvas v-show="!loading" ref="canvas" width="800" height="500" aria-label="80乘50毫米样例轮廓画布" class="h-auto w-full rounded-md border border-border bg-white" />
      <figcaption role="status" data-testid="text-output-status" class="text-sm text-muted-foreground">{{ summary }}</figcaption>
    </figure>
    <p class="text-xs leading-relaxed text-muted-foreground">文件由隔离进程生成并核对，页面不提供游客业务下载。此样例不表示正式字体、商品尺寸或制版软件已经验收。</p>
  </section>
</template>
