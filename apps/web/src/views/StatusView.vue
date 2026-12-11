<script setup lang="ts">
import { onMounted } from 'vue'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { useHealthStore } from '@/stores/health'

const health = useHealthStore()

function formatCheckedAt(value: string): string {
  const parsed = new Date(value)
  return Number.isNaN(parsed.getTime()) ? value : parsed.toLocaleString('zh-CN', { hour12: false })
}

onMounted(() => {
  void health.load()
})
</script>

<template>
  <section class="flex flex-col gap-6">
    <div class="flex flex-col gap-2">
      <h1 class="text-2xl font-semibold tracking-tight">本机运行状态</h1>
      <p class="text-sm leading-relaxed text-muted-foreground">
        页面经 Vite 代理读取 API，API 经 Drizzle 每次真实查询本机隔离 PostgreSQL。此页只验证运行闭环，不代表商品设计业务已可用。
      </p>
    </div>

    <Card data-testid="status-panel">
      <CardHeader>
        <CardTitle class="flex items-center gap-2">
          平台状态
          <Badge
            v-if="health.state === 'ready' && health.report"
            :variant="health.report.status === 'ok' ? 'secondary' : 'destructive'"
            data-testid="overall-status"
            :data-status="health.report.status"
          >
            {{ health.report.status === 'ok' ? '运行正常' : '降级运行' }}
          </Badge>
          <Badge v-else-if="health.state === 'loading'" variant="outline" data-testid="overall-status">检查中</Badge>
          <Badge v-else variant="destructive" data-testid="overall-status">{{ health.failureTitle }}</Badge>
        </CardTitle>
        <CardDescription>逐项展示本次请求真实返回的数据库状态，不使用缓存结果。</CardDescription>
      </CardHeader>

      <CardContent class="flex flex-col gap-4">
        <p v-if="health.state === 'loading'" class="text-sm text-muted-foreground" data-testid="state-loading">
          正在读取运行状态…
        </p>

        <Alert v-else-if="health.state === 'unreachable'" variant="destructive" data-testid="state-unreachable">
          <AlertTitle>{{ health.failureTitle }}</AlertTitle>
          <AlertDescription>{{ health.failureDetail }}</AlertDescription>
        </Alert>

        <dl v-else-if="health.report" class="flex flex-col divide-y divide-border text-sm">
          <div class="flex flex-wrap items-baseline gap-x-4 gap-y-1 py-3">
            <dt class="w-24 shrink-0 text-muted-foreground">数据库</dt>
            <dd class="font-medium" data-testid="database-status" :data-status="health.report.database.status">
              {{ health.report.database.status === 'ok' ? '可用' : '不可用' }}
            </dd>
          </div>
          <div class="flex flex-wrap items-baseline gap-x-4 gap-y-1 py-3">
            <dt class="w-24 shrink-0 text-muted-foreground">数据库版本</dt>
            <dd data-testid="database-version">
              {{ health.report.database.version ? `PostgreSQL ${health.report.database.version}` : '—' }}
            </dd>
          </div>
          <div class="flex flex-wrap items-baseline gap-x-4 gap-y-1 py-3">
            <dt class="w-24 shrink-0 text-muted-foreground">往返耗时</dt>
            <dd data-testid="database-latency">
              {{ health.report.database.latencyMs === null ? '—' : `${health.report.database.latencyMs} ms` }}
            </dd>
          </div>
          <div class="flex flex-wrap items-baseline gap-x-4 gap-y-1 py-3">
            <dt class="w-24 shrink-0 text-muted-foreground">检查时间</dt>
            <dd data-testid="checked-at">{{ formatCheckedAt(health.report.checkedAt) }}</dd>
          </div>
        </dl>

        <Alert v-if="health.state === 'ready' && health.report?.database.status === 'unavailable'" data-testid="database-hint">
          <AlertTitle>数据库连接不可用</AlertTitle>
          <AlertDescription>
            请确认本机隔离数据库已启动（<code class="rounded bg-muted px-1 py-0.5 font-mono text-xs">npm run db:up</code>），页面不展示底层连接细节。
          </AlertDescription>
        </Alert>

        <div>
          <Button type="button" :disabled="health.refreshing" @click="health.load()" data-testid="refresh">
            {{ health.refreshing ? '检查中…' : '重新检查' }}
          </Button>
        </div>
      </CardContent>
    </Card>
  </section>
</template>
