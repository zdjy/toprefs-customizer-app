<script setup lang="ts">
import { LoadingBlock } from '@/components/ui/feedback'
import { ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import type { ProductListResult } from '@toprefs-customizer/contracts'
import { fetchProducts } from '@/api/products'
import { Button } from '@/components/ui/button'
import { useMallSession } from './mall/useMallSession'
import { catalogMode } from '@/api/mall'
import Catalog from './mall/Catalog.vue'
const account = useMallSession()
const { state, busy: checking, message } = account
const mock = ref<boolean>()
const products = ref<ProductListResult['items']>([])
const error = ref('')
const busy = ref(false)
async function load(): Promise<void> {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try {
    products.value = (await fetchProducts()).items
  }
  catch (cause: unknown) { error.value = cause instanceof Error ? cause.message : '模板读取失败，请手动重试' }
  finally { busy.value = false }
}
let generation = 0
const resolving = ref(true)
async function resolveCatalog(): Promise<void> {
  const request = ++generation
  resolving.value = true
  try {
    const enabled = await catalogMode()
    if (request !== generation || (!enabled && !state.value)) return
    mock.value = enabled || state.value?.status !== 'unavailable'
    if (!mock.value) await load()
  }
  catch { if (request === generation) account.notice('目录状态读取失败，请重试') }
  finally { if (request === generation) resolving.value = false }
}
watch(state, resolveCatalog, { immediate: true })
</script>

<template>
  <section v-if="mock === undefined">
    <p role="status">{{ message || '正在读取商品…' }}</p>
    <LoadingBlock :busy="checking || resolving" />
    <Button v-if="!checking && !resolving" variant="outline" @click="account.refresh">重新读取商品</Button>
  </section>
  <Catalog v-else-if="mock" />
  <section v-else class="flex flex-col gap-6">
    <div class="flex flex-col gap-3">
      <h1 class="text-2xl font-semibold">选择练习模板</h1>
      <p class="text-sm leading-relaxed text-muted-foreground">这里是游客编辑机制的合成样例，不是首发裁判哨或服装。可以练习文字、图片与多面排版，当前不支持保存或下载。</p>
    </div>
    <LoadingBlock :busy="busy && !products.length" label="正在读取合成模板…" />
    <p v-if="busy && products.length" role="status">正在更新模板…</p>
    <p v-if="error" role="alert">{{ error }}</p>
    <Button v-if="error" variant="outline" :disabled="busy" @click="load">重新读取模板</Button>
    <article v-for="product in products" :key="product.id" class="flex flex-col gap-4 rounded-lg border border-border bg-card p-6">
      <h2 class="text-lg font-semibold">{{ product.name }}</h2>
      <p class="text-sm leading-relaxed text-muted-foreground">正面有两个矩形区域，背面有一个凹多边形区域。尺寸仅供技术检查，不对应真实商品。</p>
      <Button as-child class="self-start"><RouterLink :to="`/editor/${product.id}`" data-testid="start-editor">开始练习设计</RouterLink></Button>
    </article>
  </section>
</template>
