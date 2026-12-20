<script setup lang="ts">
import { nextTick, ref } from 'vue'
import { Button } from '@/components/ui/button'
import { LogIn, LogOut, UserRound, X } from 'lucide-vue-next'
import LoginForm from './LoginForm.vue'
import { useMallSession } from './useMallSession'

const account = useMallSession()
const { name, message, busy } = account
const dialog = ref<HTMLDialogElement>()
const visible = ref(false)
const action = ref('')
let trigger: HTMLElement | null = null

function close(): void {
  account.cancel()
  visible.value = false
  dialog.value?.close()
  const target = trigger
  trigger = null
  void nextTick(() => target?.focus())
}
function success(): void {
  account.notice(action.value ? '已登录，保存和下载暂未开放。' : '')
  close()
}
async function show(label = '', source = document.activeElement): Promise<void> {
  if (visible.value) return
  account.clearFeedback()
  trigger = source instanceof HTMLElement ? source : null
  action.value = label
  visible.value = true
  if (!busy.value) void account.refresh()
  await nextTick()
  dialog.value?.showModal()
}
defineExpose({ show })
</script>
<template>
  <div id="unavailable-help" class="flex flex-wrap items-center gap-2 border-b border-border bg-secondary px-3 py-1 text-sm lg:px-6">
    <span>本机模拟商城<span class="max-sm:hidden"> · 请勿输入真实账号密码</span></span>
    <strong>{{ name || (busy ? '检查中…' : '游客') }}</strong>
    <Button variant="outline" aria-haspopup="dialog" :aria-disabled="busy" @click="!busy && show()">
      <component :is="name ? UserRound : LogIn" aria-hidden="true" />{{ name ? '查看账号' : '模拟登录' }}
    </Button>
    <Button v-if="name" variant="ghost" @click="account.logout"><LogOut aria-hidden="true" />退出登录</Button>
    <span v-if="message && !visible" role="status" class="text-muted-foreground">{{ message }}</span>
  </div>
  <dialog
    ref="dialog"
    data-layer="dialog"
    aria-labelledby="mall-title"
    class="login-dialog m-auto max-h-[calc(100dvh-2.5rem)] w-[91%] max-w-[440px] overflow-y-auto overscroll-contain rounded-2xl border border-border bg-card px-5 pt-11 pb-5 text-card-foreground backdrop:bg-black/40 sm:px-10 sm:pt-12 sm:pb-6"
    @cancel.prevent="close"
  >
    <template v-if="visible">
      <Button variant="ghost" size="icon" class="absolute top-3 right-3 text-muted-foreground hover:text-foreground" title="关闭" aria-label="关闭" @click="close">
        <X aria-hidden="true" />
      </Button>
      <LoginForm
        :account="account"
        modal
        :context-note="action ? `登录后继续${action}，当前编辑内容已保留在本页。` : undefined"
        @success="success"
      />
      <p v-if="name && action" class="mt-3 text-center text-sm text-secondary-foreground">已登录，保存和下载暂未开放。</p>
      <Button variant="ghost" class="mt-3 w-full" @click="close">返回编辑</Button>
    </template>
  </dialog>
</template>
