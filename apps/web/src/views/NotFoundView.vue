<script setup lang="ts">
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
</script>

<template>
  <Card data-testid="not-found">
    <CardHeader>
      <CardTitle>页面不存在</CardTitle>
      <CardDescription>链接可能已失效，您可以返回选品页继续设计。</CardDescription>
    </CardHeader>
    <CardContent class="flex flex-wrap gap-3">
      <Button as="a" href="/products">返回选品</Button>
      <Button as="a" href="/" variant="outline">返回运行状态</Button>
    </CardContent>
  </Card>
</template>
