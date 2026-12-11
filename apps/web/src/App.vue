<script setup lang="ts">
import { RouterLink, RouterView } from 'vue-router'
</script>

<template>
  <div class="min-h-screen bg-background">
    <header class="border-b border-border bg-card">
      <div class="mx-auto flex w-full max-w-3xl flex-wrap items-center justify-between gap-3 px-5 py-4">
        <RouterLink to="/" class="flex flex-col gap-0.5 no-underline" data-testid="brand">
          <span class="text-xs font-medium tracking-[0.08em] text-muted-foreground">鼎裁商品设计平台</span>
          <span class="text-base font-semibold text-foreground">业务工程运行台</span>
        </RouterLink>
        <nav aria-label="主导航">
          <ul class="flex items-center gap-1 text-sm">
            <li>
              <RouterLink
                to="/"
                class="rounded-md px-2.5 py-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                active-class="bg-muted text-foreground"
              >
                运行状态
              </RouterLink>
            </li>
          </ul>
        </nav>
      </div>
    </header>

    <main class="mx-auto w-full max-w-3xl px-5 py-10">
      <RouterView />
    </main>

    <footer class="mx-auto w-full max-w-3xl px-5 pb-12 text-xs leading-relaxed text-muted-foreground">
      <p>
        T01 运行基线：数据库可用与不可用都显示真实结果，接口不返回凭据、绝对路径或原始数据库错误。此页不代表商品设计业务已可用。
      </p>
    </footer>
  </div>
</template>
