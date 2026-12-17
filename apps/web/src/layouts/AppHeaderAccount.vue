<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { ChevronDown, LogOut, X } from 'lucide-vue-next'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import LoginForm from '@/views/mall/LoginForm.vue'
import { useMallSession } from '@/views/mall/useMallSession'

const account = useMallSession()
const { name, message, busy, canLogin, state, logout, refresh } = account
const props = withDefaults(defineProps<{ wrap?: boolean }>(), { wrap: false })
const membership = computed(() => state.value?.status === 'authenticated' ? state.value.membership : null)
const dialog = ref<HTMLDialogElement>()
const controls = ref<HTMLElement>()
const visible = ref(false)
let trigger: HTMLElement | null = null

function close(): void {
  if (visible.value && busy.value) account.cancel()
  visible.value = false
  dialog.value?.close()
  const target = trigger
  trigger = null
  void nextTick(() => {
    if (target?.isConnected) target.focus({ preventScroll: true })
    else focusAccount()
  })
}

async function show(source: EventTarget | null): Promise<void> {
  if (visible.value) return
  trigger = source instanceof HTMLElement ? source : null
  visible.value = true
  await nextTick()
  dialog.value?.showModal()
}

function focusAccount(): void {
  controls.value?.querySelector<HTMLElement>('[data-account-trigger]')?.focus({ preventScroll: true })
}

async function signOut(): Promise<void> {
  if (visible.value) close()
  await logout()
  await nextTick()
  if (document.activeElement === document.body || controls.value?.contains(document.activeElement)) focusAccount()
}
</script>
<template>
  <div ref="controls" class="flex min-w-0 items-center gap-4 text-sm" :class="props.wrap ? 'flex-wrap justify-between' : 'flex-nowrap'">
    <div v-if="props.wrap && name" class="flex w-full min-w-0 items-center justify-between gap-3">
      <div class="min-w-0">
        <p class="truncate font-semibold" :title="name">{{ name }}</p>
        <p v-if="membership" data-testid="membership" class="mt-1 text-xs text-muted-foreground">
          {{ membership.label }} · {{ membership.active ? '有效' : '已失效' }}
          <span v-if="membership.expiresOn" class="block">到期日 {{ membership.expiresOn }}</span>
        </p>
      </div>
      <button data-account-trigger type="button" class="min-h-11 shrink-0 font-medium hover:underline" :disabled="busy" @click="signOut">退出登录</button>
    </div>
    <DropdownMenu v-else-if="name">
      <DropdownMenuTrigger data-account-trigger class="flex min-h-11 items-center gap-1.5 text-sm font-semibold transition-colors duration-200 hover:text-foreground/80">
        {{ name }}
        <ChevronDown class="h-3.5 w-3.5" aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" class="w-56">
        <DropdownMenuLabel>
          <div class="flex flex-col gap-0.5">
            <span class="text-sm font-semibold">{{ name }}</span>
            <span v-if="membership" data-testid="membership" class="text-xs font-normal text-muted-foreground">
              {{ membership.label }}<span v-if="membership.active"> · 有效</span><span v-else> · 已失效</span>
              <span v-if="membership.expiresOn" class="block mt-0.5">到期日 {{ membership.expiresOn }}</span>
            </span>
          </div>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem @select="signOut" class="cursor-pointer text-destructive focus:text-destructive">
          <LogOut class="mr-2 h-4 w-4" aria-hidden="true" />
          退出登录
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
    
    <template v-else-if="canLogin">
      <span v-if="props.wrap" class="font-medium">账号</span>
      <button
        type="button"
        class="shrink-0 bg-foreground px-5 text-sm font-bold text-background transition-opacity duration-200 hover:opacity-90"
        data-account-trigger
        :class="props.wrap ? 'ml-auto min-h-11' : 'h-11'"
        aria-haspopup="dialog"
        :aria-disabled="busy"
        @click="!busy && show($event.currentTarget)"
      >登录</button>
    </template>
    
    <!-- 加载状态 -->
    <span v-else-if="message && !visible" role="status" class="text-sm text-muted-foreground" :title="message">{{ message }}</span>
    
    <!-- 错误时显示重试 -->
    <button v-if="!busy && !state && !visible" data-account-trigger class="shrink-0 text-sm font-medium text-foreground/70 transition-colors duration-200 hover:text-foreground hover:underline" @click="refresh">重新检查</button>
    <dialog
      ref="dialog"
      aria-labelledby="mall-title"
      class="m-auto max-h-[calc(100dvh-2.5rem)] w-[91%] max-w-[440px] overflow-y-auto overscroll-contain rounded-2xl border border-border bg-card px-6 pt-12 pb-6 text-card-foreground shadow-2xl backdrop:bg-black/50 backdrop:backdrop-blur-sm sm:px-10 sm:pt-14"
      @cancel.prevent="close"
    >
      <template v-if="visible">
        <Button 
          variant="ghost" 
          size="icon" 
          title="关闭"
          class="absolute top-3 right-3 transition-colors duration-[180ms]" 
          aria-label="关闭" 
          @click="close"
        >
          <X aria-hidden="true" />
        </Button>
        <LoginForm :account="account" modal @success="close" />
        <Button v-if="name" variant="outline" class="mt-4 w-full transition-all duration-200 hover:border-destructive hover:text-destructive" @click="signOut">
          退出登录
        </Button>
        <Button variant="ghost" class="mt-2 w-full transition-all duration-200" @click="close">返回</Button>
      </template>
    </dialog>
  </div>
</template>
