<script setup lang="ts">
import { ArrowLeft } from 'lucide-vue-next'
import { RouterLink } from 'vue-router'
defineProps<{ modal?: boolean }>()
</script>
<template>
  <div
    class="login-surface relative isolate flex min-h-dvh flex-col items-center overflow-clip px-[4.5%]"
    :class="modal ? 'py-5' : 'pt-16 pb-6 sm:py-20'"
  >
    <svg aria-hidden="true" viewBox="0 0 610 800" fill="none" class="login-court pointer-events-none absolute -z-10" :class="{ 'opacity-80': modal }">
      <g transform="translate(491 271) rotate(17)" stroke="currentColor" stroke-width="2.5">
        <g class="court-lines">
          <path d="M80 -600V530M80 440H-110A460 460 0 0 1 -110 -440H80" />
          <path class="court-paint" d="M-272 -158H80V158H-272Z" />
          <path d="M-272 -116a116 116 0 0 0 0 232" />
          <path d="M-272 -116a116 116 0 0 1 0 232" stroke-dasharray="13 12" />
          <path d="M-174 -158v-10m72 10v-10m72 10v-10M-174 158v10m72 -10v10m72 -10v10M24 -81H0a81 81 0 1 0 0 162h24M17 -59V59" />
          <circle class="court-rim" r="14" stroke-width="4.5" />
        </g>
      </g>
    </svg>
    <div v-if="!modal" class="absolute inset-x-[4.5%] top-3 flex items-center justify-between sm:inset-x-12 sm:top-5">
      <RouterLink
        replace
        to="/products"
        class="-ml-2.5 inline-flex min-h-11 items-center gap-2 rounded-lg px-2.5 text-sm font-medium text-secondary-foreground transition-colors hover:bg-card/85 hover:text-foreground"
      >
        <ArrowLeft aria-hidden="true" class="size-4" />返回
      </RouterLink>
      <img src="/tmart-logo.svg" class="h-auto w-18 sm:w-22" alt="鼎裁商城" />
    </div>
    <section
      class="login-card relative my-auto w-full rounded-2xl border border-border bg-card px-5 pt-9 text-card-foreground sm:pt-11"
      :class="modal ? 'max-w-[440px] pb-4 sm:px-10' : 'max-w-md pb-8 sm:px-11 sm:pb-11'"
    >
      <slot />
    </section>
  </div>
</template>
