<script setup lang="ts">
import { LoadingBlock } from '@/components/ui/feedback'
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter, RouterLink } from 'vue-router'
import type { MallItem } from '@toprefs-customizer/contracts'
import { Button } from '@/components/ui/button'
import { catalog, detail, mallError, mallImage } from '@/api/mall'

const route = useRoute()
const router = useRouter()
const query = ref('')
const items = ref<MallItem[]>([])
const selected = ref('')
const error = ref('')
const busy = ref(false)
const category = ref('')
const categories = computed(() => [...new Set(items.value.map(item => item.category).filter(Boolean))])
const visible = computed(() => category.value ? items.value.filter(item => item.category === category.value) : items.value)
const choice = computed(() => items.value[0]?.variants.find(option => option.id === selected.value))
function amount(item: MallItem) {
  if (choice.value) return choice.value.price
  return item.salePrice === undefined ? item.price : item.salePrice
}
function fallback(event: Event, item: MallItem) {
  const img = event.target as HTMLImageElement
  const main = mallImage(item, null)
  if (img.getAttribute('src') === '/mall/missing.svg') return
  img.src = img.getAttribute('src') === main ? '/mall/missing.svg' : main
}
let generation = 0
let previousQuery = ''
async function load(): Promise<void> {
  const current = ++generation
  const id = route.query.id
  query.value = String(id ?? route.query.q ?? '')
  error.value = ''
  busy.value = true
  const key = JSON.stringify([id, query.value])
  if (key !== previousQuery) {
    previousQuery = key
    selected.value = ''
    category.value = ''
    items.value = []
  }
  try {
    const result = id !== undefined ? [await detail(String(id))] : await catalog(query.value)
    if (current !== generation) return
    items.value = result
    if (id && result[0]?.variants.length === 1 && result[0].variants[0].designable !== false) selected.value = result[0].variants[0].id
  } catch (cause) {
    if (current === generation) error.value = mallError(cause)
  } finally {
    if (current === generation) busy.value = false
  }
}
watch(() => route.fullPath, load, { immediate: true })
</script>
<template>
  <section class="grid gap-5">
    <div class="grid gap-2">
      <h1 class="text-2xl font-semibold">选择要设计的商品</h1>
      <p class="text-sm text-muted-foreground">价格和库存来自本地快照。售罄规格也可在合成练习板上试设计。</p>
    </div>
    <div v-if="!route.query.id && categories.length" class="flex flex-wrap items-center gap-2">
      <select v-model="category" aria-label="商品分类" class="min-h-11 max-w-full rounded-md border border-input bg-card px-3 text-sm">
        <option value="">全部分类</option>
        <option v-for="entry in categories" :key="entry" :value="entry">{{ entry }}</option>
      </select>
    </div>
    <LoadingBlock :busy="busy && !items.length" label="正在读取商品…">
      <div class="grid gap-5" :class="{ 'sm:grid-cols-2': !route.query.id }">
        <div v-for="n in (route.query.id ? 1 : 4)" :key="n" class="grid gap-4 rounded-lg border bg-card p-4">
          <div class="h-36 rounded-md bg-muted" />
          <div class="h-5 w-2/3 rounded-sm bg-muted" />
          <div class="h-4 w-1/3 rounded-sm bg-muted" />
          <div class="h-11 rounded-md bg-muted" />
        </div>
      </div>
    </LoadingBlock>
    <p v-if="busy && items.length" role="status">正在更新商品…</p>
    <div v-else-if="error" role="alert" class="flex items-center justify-between gap-2"><span>{{ error }}</span><Button variant="outline" @click="load">重试</Button></div>
    <div v-else-if="!busy && !items.length" class="grid justify-items-start gap-3">
      <p role="status">没有匹配的商品，请换个关键词。</p>
      <Button v-if="query" variant="outline" @click="router.replace('/products')">清除搜索条件</Button>
      <Button v-else variant="outline" @click="load">重新加载</Button>
    </div>
    <div v-if="items.length" :inert="busy || !!error" :class="['grid gap-5', route.query.id ? '' : 'sm:grid-cols-2']">
      <article v-for="item in visible" :key="item.id" class="grid gap-4 rounded-lg border border-border bg-card p-4">
        <img class="h-36 w-full rounded-md bg-secondary object-contain" :src="mallImage(item, selected)" :alt="item.name" @error="fallback($event, item)" />
        <h2 class="flex items-center justify-between gap-2 font-semibold">{{ item.name }} <span class="text-sm font-normal text-muted-foreground">{{ item.id }}</span></h2>
        <p v-if="item.brand || item.category" class="text-sm text-muted-foreground">{{ [item.brand, item.category].filter(Boolean).join(' · ') }}</p>
        <p v-if="amount(item) !== undefined" class="text-sm font-medium">
          {{ amount(item) === null ? '价格待定' : `¥${amount(item)}` }}
          <span v-if="(choice ? choice.stock : item.stock) != null" class="ml-3 text-muted-foreground">
            {{ (choice ? choice.stock : item.stock) === 0 ? '售罄' : `库存 ${choice ? choice.stock : item.stock}` }}
          </span>
        </p>
        <template v-if="route.query.id">
          <p v-if="item.summary" class="text-sm text-muted-foreground">{{ item.summary }}</p>
          <p v-if="item.description" class="whitespace-pre-line break-words text-sm">{{ item.description }}</p>
          <p v-if="!item.variants.length && !item.designable" role="status">暂无公开规格，暂不能进入设计。</p>
          <fieldset v-if="item.variants.length" class="min-w-0 flex flex-wrap gap-2"><legend class="mb-2 text-sm">请选择规格</legend>
            <label v-for="variant in item.variants" :key="variant.id" class="flex min-h-11 items-center gap-2 rounded-md border border-input px-3 transition-colors duration-[180ms] has-checked:border-primary has-checked:bg-muted">
              <input v-model="selected" :disabled="variant.designable === false" type="radio" name="variant" :value="variant.id" />{{ variant.label }}<span v-if="variant.soldOut" class="text-xs text-muted-foreground">售罄</span>
            </label>
          </fieldset>
          <p v-if="item.variants.length && item.designable === false" role="status">暂未配置设计模板</p>
          <Button v-if="item.designable ?? item.variants.length" :disabled="!!item.variants.length && (!choice || choice.designable === false)" @click="router.push({ path: `/editor/${item.id}`, query: selected ? { variant: selected } : {} })">进入设计</Button>
        </template>
        <Button v-else as-child variant="outline"><RouterLink :to="{ query: { id: item.id } }">{{ item.variants.length ? '查看规格' : '查看详情' }}</RouterLink></Button>
      </article>
    </div>
  </section>
</template>
