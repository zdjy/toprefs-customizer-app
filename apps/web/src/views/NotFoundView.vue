<script setup lang="ts">
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
</script>

<template>
  <Card data-testid="not-found">
    <CardHeader>
      <CardTitle>页面不存在</CardTitle>
      <CardDescription>当前原型只有运行状态页，其他路径尚未实现。</CardDescription>
    </CardHeader>
    <CardContent>
      <Button as="a" href="/" variant="outline">返回运行状态</Button>
    </CardContent>
  </Card>
</template>
