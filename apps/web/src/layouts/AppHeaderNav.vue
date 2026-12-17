<script setup lang="ts">
import { RouterLink, useRoute } from 'vue-router'
import { LayoutGrid, PanelsTopLeft, Settings, Trash2 } from 'lucide-vue-next'
import { mainNavigation } from './navigation'

defineProps<{ layout: 'row' | 'column' }>()
defineEmits<{ navigate: [] }>()
const route = useRoute()
const isCurrent = (to?: string) => !!to && route.path === to
const icons: Record<string, typeof LayoutGrid> = {
  products: LayoutGrid,
  designs: PanelsTopLeft,
  trash: Trash2,
  admin: Settings,
}
</script>
<template>
  <nav aria-label="主导航">
    <ul class="text-sm" :class="layout === 'row' ? 'flex items-center gap-1' : 'grid gap-1'">
      <li v-for="item in mainNavigation" :key="item.id">
        <RouterLink
          v-if="item.to"
          :to="item.to"
          :aria-current="isCurrent(item.to) ? 'page' : undefined"
          class="relative flex min-h-11 items-center text-sm font-semibold tracking-[0.02em] transition-colors duration-200"
          :class="[
            layout === 'column' ? 'w-full gap-3 rounded-lg px-3' : 'px-4',
            isCurrent(item.to)
              ? layout === 'row'
                ? 'text-foreground after:absolute after:bottom-0 after:left-4 after:right-4 after:h-[3px] after:rounded-full after:bg-primary'
                : 'bg-muted text-foreground before:absolute before:-left-1.5 before:h-6 before:w-[3px] before:rounded-full before:bg-primary'
              : layout === 'column'
                ? 'text-foreground/80 hover:text-foreground hover:bg-muted/60'
                : 'text-foreground/80 hover:text-foreground',
          ]"
          @click="$emit('navigate')"
        >
          <component :is="icons[item.id]" v-if="layout === 'column'" class="size-[18px]" aria-hidden="true" />
          {{ item.label }}
        </RouterLink>
        <span
          v-else
          aria-disabled="true"
          class="flex min-h-11 cursor-default items-center text-sm font-medium"
          :class="layout === 'column' ? 'gap-3 px-3 text-muted-foreground' : 'gap-1.5 px-4 text-muted-foreground/60'"
        >
          <component :is="icons[item.id]" v-if="layout === 'column'" class="size-[18px] shrink-0" aria-hidden="true" />
          {{ item.label }}
          <span
            class="whitespace-nowrap text-muted-foreground"
            :class="layout === 'column' ? 'ml-auto text-xs font-normal' : 'rounded-sm bg-muted px-1.5 py-0.5 text-[10px] font-medium leading-none'"
          >即将开放</span>
        </span>
      </li>
    </ul>
  </nav>
</template>
