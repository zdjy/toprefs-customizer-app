<script setup lang="ts">
import { useRoute } from 'vue-router'
import AppHeader from './AppHeader.vue'

const route = useRoute()
</script>
<template>
  <div class="flex min-h-screen flex-col" :class="route.meta.fullBleed ? 'studio-gallery-page' : 'bg-background'">
    <a
      href="#main"
      class="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-md focus:border focus:border-input focus:bg-card focus:px-3 focus:py-2 focus:text-sm focus:text-foreground"
    >跳到主内容</a>
    <AppHeader />
    <main
      id="main"
      tabindex="-1"
      :class="route.meta.fullBleed ? 'w-full flex-1' : 'mx-auto w-full max-w-7xl flex-1 px-4 py-8 xl:px-6'"
    >
      <slot />
    </main>
    <footer v-if="$slots.footer" class="mx-auto w-full max-w-7xl px-4 pb-12 text-xs leading-relaxed text-muted-foreground xl:px-6">
      <slot name="footer" />
    </footer>
  </div>
</template>
