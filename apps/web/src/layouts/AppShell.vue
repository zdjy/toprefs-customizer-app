<script setup lang="ts">
import AppHeader from './AppHeader.vue'
</script>
<template>
  <div class="flex min-h-screen flex-col bg-background">
    <a
      href="#main"
      class="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-md focus:border focus:border-input focus:bg-card focus:px-3 focus:py-2 focus:text-sm focus:text-foreground"
    >跳到主内容</a>
    <AppHeader />
    <main id="main" tabindex="-1" class="mx-auto w-full max-w-6xl flex-1 px-4 py-8 2xl:max-w-7xl xl:px-6">
      <slot />
    </main>
    <footer class="mx-auto w-full max-w-6xl px-4 pb-12 text-xs leading-relaxed text-muted-foreground 2xl:max-w-7xl xl:px-6">
      <slot name="footer" />
    </footer>
  </div>
</template>
