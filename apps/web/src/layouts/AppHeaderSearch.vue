<script setup lang="ts">
import { onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { Search } from 'lucide-vue-next'

const props = defineProps<{ autofocus?: boolean }>()
const emit = defineEmits<{ submitted: [] }>()
const route = useRoute()
const router = useRouter()
const field = ref<HTMLInputElement>()
const query = ref('')
const focused = ref(false)

function sync(): void {
  const id = route.query.id
  const q = route.query.q
  query.value = typeof id === 'string' ? id : typeof q === 'string' ? q : ''
}

watch(() => route.fullPath, sync, { immediate: true })
onMounted(() => {
  if (props.autofocus) field.value?.focus()
})

function submit(): void {
  const value = query.value.trim()
  if (!value) void router.push({ path: '/products' })
  else if (/^\d+$/.test(value)) void router.push({ path: '/products', query: { id: value } })
  else void router.push({ path: '/products', query: { q: value } })
  emit('submitted')
}
</script>
<template>
  <form 
    role="search" 
    class="group relative flex min-w-0 items-center transition-all duration-200"
    :class="focused && 'ring-2 ring-ring/20 rounded-lg'"
    @submit.prevent="submit"
  >
    <div v-if="autofocus" class="pointer-events-none absolute left-3 flex items-center">
      <Search class="h-4 w-4 text-muted-foreground transition-colors duration-200 group-focus-within:text-foreground" aria-hidden="true" />
    </div>
    <input
      ref="field"
      v-model="query"
      aria-label="商品名称或编号"
      placeholder="搜索商品..."
      maxlength="60"
      class="h-10 w-full rounded-lg border border-input bg-background/50 px-3 text-[13px] placeholder:text-muted-foreground/60 transition-all duration-200 hover:border-input/80 focus:border-ring focus:bg-background focus:outline-none focus:ring-2 focus:ring-ring/20"
      :class="autofocus ? 'pl-9' : 'pr-11'"
      @focus="focused = true"
      @blur="focused = false"
    />
    <button v-if="!autofocus" type="submit" class="absolute right-0 grid size-11 place-items-center rounded-md hover:bg-muted" aria-label="搜索商品" title="搜索商品">
      <Search class="size-4" aria-hidden="true" />
    </button>
  </form>
</template>
