<script setup lang="ts">
import { provideNotices, NoticeHost } from '@/components/ui/feedback'
import { watch } from 'vue'
import { RouterView, useRoute } from 'vue-router'
import AppShell from '@/layouts/AppShell.vue'
const route = useRoute()
const notices = provideNotices()
watch(() => route.fullPath, notices.dismiss)
</script>

<template>
  <RouterView v-if="route.meta.workbench" :key="route.fullPath" />
  <AppShell v-else>
    <RouterView />
    <template v-if="route.name !== 'my-designs' && route.name !== 'admin'" #footer>
      <p>
        T01 运行基线：数据库可用与不可用都显示真实结果，接口不返回凭据、绝对路径或原始数据库错误。此页不代表商品设计业务已可用。
      </p>
    </template>
  </AppShell>
  <NoticeHost />
</template>
