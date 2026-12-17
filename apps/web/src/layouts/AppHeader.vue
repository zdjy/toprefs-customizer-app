<script setup lang="ts">
import { ref, watch } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import { useMediaQuery, useScrollLock } from '@vueuse/core'
import { Menu, Search, X } from 'lucide-vue-next'
import { Button } from '@/components/ui/button'
import AppHeaderAccount from './AppHeaderAccount.vue'
import AppHeaderNav from './AppHeaderNav.vue'
import AppHeaderSearch from './AppHeaderSearch.vue'

const route = useRoute()
const desktop = useMediaQuery('(min-width: 1280px)')
const drawer = ref<HTMLDialogElement>()
const menuOpen = ref(false)
const searchOpen = ref(false)
const scrollLocked = useScrollLock(document.body)

function closeSearch(restoreFocus = false): void {
  if (!searchOpen.value) return
  searchOpen.value = false
  if (restoreFocus) document.getElementById('header-search-button')?.focus({ preventScroll: true })
}

function openMenu(): void {
  if (!drawer.value || drawer.value.open) return
  closeSearch()
  drawer.value.showModal()
  menuOpen.value = true
  scrollLocked.value = true
}

function closeMenu(): void {
  if (!menuOpen.value) return
  drawer.value?.close()
  menuOpen.value = false
  scrollLocked.value = false
  document.getElementById('header-menu-button')?.focus({ preventScroll: true })
}

watch([desktop, () => route.fullPath], () => {
  closeSearch()
  closeMenu()
})
</script>
<template>
  <header class="sticky top-0 z-40 bg-card/95 backdrop-blur-md border-b border-border/80 shadow-[0_2px_14px_rgba(0,0,0,0.04)]" @keydown.esc="closeSearch(true)">
    <div class="mx-auto flex h-14 xl:h-20 w-full max-w-7xl items-center gap-4 xl:gap-6 px-4 xl:px-6 2xl:max-w-[1440px]">
      <RouterLink
        to="/products"
        data-testid="brand"
        class="group flex shrink-0 items-center gap-2.5 py-2 transition-all duration-200 hover:opacity-80"
        aria-label="鼎裁商城"
      >
        <img src="/tmart-logo.svg" alt="鼎裁商城" class="h-7 xl:h-9 w-auto transition-transform duration-300 group-hover:scale-[1.02]" />
      </RouterLink>
      <div v-if="desktop" class="h-7 w-px bg-border/60" aria-hidden="true" />
      <AppHeaderNav v-if="desktop" layout="row" class="shrink-0" />
      <div class="flex-1" />
      <AppHeaderSearch v-if="desktop" class="ml-auto w-56 shrink" />
      <AppHeaderAccount v-if="desktop" class="shrink-0" />
      <div v-else class="flex items-center gap-1">
        <Button
          id="header-search-button"
          variant="ghost"
          size="icon"
          class="size-11 transition-all duration-200 active:scale-95 hover:bg-muted"
          aria-label="搜索"
          title="搜索"
          :aria-expanded="searchOpen"
          aria-controls="header-search-panel"
          @click="searchOpen = !searchOpen"
        >
          <component
            :is="searchOpen ? X : Search"
            aria-hidden="true"
            class="h-5 w-5 transition-transform duration-200"
            :class="searchOpen && 'rotate-90'"
          />
        </Button>
        <Button
          id="header-menu-button"
          variant="ghost"
          size="icon"
          class="size-11 hover:bg-muted"
          aria-label="打开菜单"
          title="打开菜单"
          aria-haspopup="dialog"
          :aria-expanded="menuOpen"
          aria-controls="header-menu-panel"
          @click="openMenu"
        >
          <Menu aria-hidden="true" class="size-5" />
        </Button>
      </div>
    </div>
    <Transition
      enter-active-class="transition-all duration-200 ease-out overflow-hidden"
      enter-from-class="opacity-0 max-h-0"
      enter-to-class="opacity-100 max-h-24"
      leave-active-class="transition-all duration-150 ease-in overflow-hidden"
      leave-from-class="opacity-100 max-h-24"
      leave-to-class="opacity-0 max-h-0"
    >
      <div v-if="!desktop && searchOpen" id="header-search-panel" class="border-t border-border/60 bg-muted/20 px-4 py-3">
        <AppHeaderSearch autofocus @submitted="closeSearch()" />
      </div>
    </Transition>
    <dialog
      v-if="!desktop"
      id="header-menu-panel"
      ref="drawer" data-layer="drawer"
      aria-label="商城菜单"
      class="fixed inset-0 m-0 h-dvh max-h-none w-full max-w-none overflow-clip bg-transparent p-0 text-card-foreground backdrop:bg-black/35 motion-safe:backdrop:animate-in motion-safe:backdrop:fade-in-0 motion-safe:backdrop:duration-[220ms]"
      @click.self="closeMenu"
      @cancel.self.prevent="closeMenu"
    >
      <!-- 外层禁止焦点触发横向滚动，入场只移动面板，导航仍可纵向滚动。 -->
      <div class="ml-auto flex h-full w-[82%] max-w-80 flex-col overflow-hidden rounded-l-2xl bg-card pt-[env(safe-area-inset-top)] shadow-xl">
        <div class="flex min-h-16 shrink-0 items-center justify-between pl-5 pr-3">
          <img src="/tmart-logo.svg" alt="鼎裁商城" class="h-7 w-auto" />
          <button type="button" autofocus aria-label="关闭菜单" title="关闭菜单" class="grid size-11 place-items-center rounded-lg hover:bg-muted active:bg-muted" @click="closeMenu">
            <X class="size-5" aria-hidden="true" />
          </button>
        </div>
        <AppHeaderNav layout="column" class="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-2" @navigate="closeMenu" />
        <div class="mx-4 max-h-[45%] shrink-0 overflow-y-auto overscroll-contain border-t border-border pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          <AppHeaderAccount wrap />
        </div>
      </div>
    </dialog>
  </header>
</template>
