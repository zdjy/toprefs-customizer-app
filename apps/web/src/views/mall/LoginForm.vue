<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import { CircleAlert, CircleCheck, Eye, EyeOff, Info, Loader2, RefreshCw, ShieldAlert, TriangleAlert } from 'lucide-vue-next'
import { Button } from '@/components/ui/button'
import { BusyButton, LoadingBlock } from '@/components/ui/feedback'
import type { useMallSession } from './useMallSession'

const props = defineProps<{
  account: ReturnType<typeof useMallSession>
  modal?: boolean
  contextNote?: string
  showGuestExit?: boolean
}>()
const emit = defineEmits<{ success: [] }>()
const { canLogin, busy, activity, message, hint, tone, failureKind, state, login, refresh, cancel, clearFeedback, name } = props.account

const accountField = ref<HTMLInputElement>()
const passwordField = ref<HTMLInputElement>()
const draftAccount = ref('')
const revealed = ref(false)
const capsLock = ref(false)
const accountError = ref('')
const passwordError = ref('')
const slowSubmit = ref(false)

const membership = computed(() => state.value?.status === 'authenticated' ? state.value.membership : null)
const checking = computed(() => activity.value === 'checking' || activity.value === 'revoking')
const submitting = computed(() => activity.value === 'submitting')
const formReady = computed(() => canLogin.value && !checking.value)
const needsRecheck = computed(() => !busy.value && (!state.value || state.value.status === 'unavailable'))
const showBanner = computed(() => Boolean(message.value) && !submitting.value)
const bannerClass = computed(() => {
  switch (tone.value) {
    case 'error': return 'border-primary-border bg-primary-soft text-destructive'
    case 'warn': return 'border-warn-border bg-warn-soft text-warn'
    case 'success': return 'border-ok-border bg-ok-soft text-ok'
    default: return 'border-border-strong bg-secondary text-secondary-foreground'
  }
})
const bannerIcon = computed(() => {
  switch (tone.value) {
    case 'error': return CircleAlert
    case 'warn': return TriangleAlert
    case 'success': return CircleCheck
    case 'pending': return Loader2
    default: return Info
  }
})

watch(submitting, (active, _, onCleanup) => {
  slowSubmit.value = false
  if (!active) return
  const timer = setTimeout(() => { slowSubmit.value = true }, 2500)
  onCleanup(() => clearTimeout(timer))
})

function onAccountInput(): void {
  accountError.value = ''
  clearFeedback()
}

function onPasswordInput(): void {
  passwordError.value = ''
  clearFeedback()
}

function syncCapsLock(event: KeyboardEvent): void {
  capsLock.value = Boolean(event.getModifierState?.('CapsLock'))
}

async function submit(): Promise<void> {
  const account = accountField.value
  const password = passwordField.value
  if (busy.value || !account || !password) return
  const id = draftAccount.value.trim()
  accountError.value = id && id.length <= 180 ? '' : '请输入模拟用户名、邮箱或手机号。'
  passwordError.value = password.value ? '' : '请输入密码。'
  if (accountError.value || passwordError.value) {
    if (accountError.value) account.focus()
    else password.focus()
    return
  }
  const result = login(id, password.value)
  password.value = ''
  revealed.value = false
  capsLock.value = false
  if (await result) {
    draftAccount.value = ''
    emit('success')
    return
  }
  await nextTick()
  if (failureKind.value === 'rate_limited') accountField.value?.focus()
  else if (failureKind.value === 'credentials' || failureKind.value === 'timeout') passwordField.value?.focus()
}
</script>
<template>
  <img src="/refone-review.svg" alt="RefOne" class="mx-auto h-auto w-29" :class="{ 'sm:w-32': !modal }" />
  <h1 id="mall-title" class="mt-4 text-center text-[22px] font-semibold tracking-tight text-foreground" :class="{ 'sm:text-[26px]': !modal }">
    {{ name ? '当前账号' : '账号登录' }}
  </h1>
  <p v-if="contextNote && !name" class="mt-2 text-center text-sm leading-relaxed text-secondary-foreground">
    {{ contextNote }}
  </p>
  <p
    v-if="formReady"
    class="mt-2.5 flex items-center justify-center gap-1.5 text-center text-xs leading-relaxed text-muted-foreground"
  >
    <ShieldAlert class="size-3.5 shrink-0" aria-hidden="true" />
    <span>仅限模拟账号，请勿输入真实账号和密码。</span>
  </p>
  <div
    role="status"
    :aria-live="tone === 'error' ? 'assertive' : 'polite'"
    aria-atomic="true"
    :class="showBanner ? ['mt-4 flex items-start gap-2.5 rounded-lg border px-3.5 py-3 text-left text-sm', bannerClass] : 'sr-only'"
  >
    <template v-if="showBanner">
      <component
        :is="bannerIcon"
        class="mt-0.5 size-4 shrink-0"
        :class="{ 'animate-spin motion-reduce:animate-none': tone === 'pending' }"
        aria-hidden="true"
      />
      <div class="min-w-0 flex-1">
        <p class="font-medium leading-snug wrap-anywhere">{{ message }}</p>
        <p v-if="hint" class="mt-1 text-xs font-normal leading-relaxed wrap-anywhere">{{ hint }}</p>
      </div>
    </template>
    <template v-else>{{ message }}</template>
  </div>
  <LoadingBlock :busy="checking || (busy && !state)" class="mt-6">
    <div class="grid gap-5">
      <div v-for="i in 2" :key="i" class="grid gap-2">
        <div class="h-4 w-20 rounded-sm bg-muted" />
        <div class="h-12 rounded-lg bg-muted" />
      </div>
      <div class="mt-1 h-12 rounded-lg bg-muted" />
    </div>
  </LoadingBlock>
  <form v-if="formReady" class="mt-6 grid gap-5" autocomplete="off" novalidate @submit.prevent="submit">
    <div class="grid min-w-0 gap-2">
      <label class="text-sm font-semibold text-foreground" for="mall-login">RefOne 账号</label>
      <input
        id="mall-login"
        ref="accountField"
        v-model="draftAccount"
        required
        maxlength="180"
        autocapitalize="none"
        spellcheck="false"
        placeholder="模拟用户名、邮箱或手机号"
        class="h-12 min-w-0 rounded-lg border border-input bg-card px-3.5 text-base text-foreground placeholder:text-muted-foreground transition-colors hover:border-foreground/60 focus:border-foreground disabled:cursor-not-allowed disabled:bg-muted/60 disabled:opacity-70 aria-invalid:border-destructive aria-invalid:bg-primary-soft/50"
        :disabled="busy"
        :aria-invalid="!!accountError"
        :aria-describedby="accountError ? 'account-error' : undefined"
        @input="onAccountInput"
      />
      <span v-if="accountError" id="account-error" role="alert" class="flex items-start gap-1.5 text-sm text-destructive">
        <CircleAlert class="mt-0.5 size-4 shrink-0" aria-hidden="true" />
        <span>{{ accountError }}</span>
      </span>
    </div>
    <div class="grid min-w-0 gap-2">
      <label class="text-sm font-semibold text-foreground" for="mall-password">密码</label>
      <div class="relative min-w-0">
        <input
          id="mall-password"
          ref="passwordField"
          :type="revealed ? 'text' : 'password'"
          required
          maxlength="512"
          autocomplete="new-password"
          spellcheck="false"
          placeholder="请输入密码"
          class="h-12 w-full rounded-lg border border-input bg-card pr-13 pl-3.5 text-base text-foreground placeholder:text-muted-foreground transition-colors hover:border-foreground/60 focus:border-foreground disabled:cursor-not-allowed disabled:bg-muted/60 disabled:opacity-70 aria-invalid:border-destructive aria-invalid:bg-primary-soft/50"
          :disabled="busy"
          :aria-invalid="!!passwordError"
          :aria-describedby="passwordError ? 'password-error' : capsLock ? 'caps-lock-hint' : undefined"
          @input="onPasswordInput"
          @keydown="syncCapsLock"
          @keyup="syncCapsLock"
          @blur="capsLock = false"
        />
        <Button
          type="button"
          variant="ghost"
          size="icon"
          class="absolute top-0.5 right-0.5 text-muted-foreground hover:text-foreground"
          :disabled="busy"
          :aria-pressed="revealed"
          :aria-label="revealed ? '隐藏密码' : '显示密码'"
          :title="revealed ? '隐藏密码' : '显示密码'"
          @click="revealed = !revealed"
        >
          <component :is="revealed ? EyeOff : Eye" class="size-5" aria-hidden="true" />
        </Button>
      </div>
      <span v-if="passwordError" id="password-error" role="alert" class="flex items-start gap-1.5 text-sm text-destructive">
        <CircleAlert class="mt-0.5 size-4 shrink-0" aria-hidden="true" />
        <span>{{ passwordError }}</span>
      </span>
      <span v-else-if="capsLock" id="caps-lock-hint" class="flex items-center gap-1.5 text-xs text-warn">
        <TriangleAlert class="size-3.5 shrink-0" aria-hidden="true" />
        <span>当前已开启大写锁定，请注意区分大小写。</span>
      </span>
    </div>
    <BusyButton type="submit" class="mt-1 min-h-12 w-full text-base font-semibold" :busy="busy" pending="登录中…">登录</BusyButton>
    <div v-if="slowSubmit" class="flex items-center justify-between gap-3 px-1 text-xs text-muted-foreground">
      <span>正在等待商城验证响应…</span>
      <button type="button" class="min-h-11 shrink-0 px-2 font-medium text-foreground underline-offset-4 hover:underline" @click="cancel">
        取消本次登录
      </button>
    </div>
  </form>
  <div v-else-if="needsRecheck" class="mt-5 grid gap-2.5">
    <Button variant="outline" class="w-full" @click="refresh">
      <RefreshCw aria-hidden="true" />重新检查
    </Button>
    <RouterLink
      v-if="showGuestExit"
      replace
      to="/products"
      class="inline-flex min-h-11 w-full items-center justify-center rounded-lg text-sm font-medium text-secondary-foreground transition-colors hover:bg-muted hover:text-foreground"
    >
      以游客身份浏览商品
    </RouterLink>
  </div>
  <div v-else-if="name" class="mt-5 rounded-xl border border-ok-border bg-ok-soft px-4 py-4 text-center">
    <div class="inline-flex items-center gap-1.5 text-xs font-medium text-ok">
      <CircleCheck class="size-4 shrink-0" aria-hidden="true" />
      <span>已通过模拟身份核验</span>
    </div>
    <p class="mt-1.5 text-base font-semibold text-foreground wrap-anywhere">{{ name }}</p>
    <p v-if="membership" class="mt-1 text-xs text-secondary-foreground">
      {{ membership.label }} · {{ membership.active ? '有效' : '已失效' }}
      <span v-if="membership.expiresOn"> · 到期日 {{ membership.expiresOn }}</span>
    </p>
  </div>
</template>
