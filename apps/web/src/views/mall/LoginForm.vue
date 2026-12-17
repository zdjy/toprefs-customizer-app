<script setup lang="ts">
import { BusyButton, LoadingBlock } from '@/components/ui/feedback'
import { ref } from 'vue'
import { Eye, EyeOff } from 'lucide-vue-next'
import { Button } from '@/components/ui/button'
import type { useMallSession } from './useMallSession'

const props = defineProps<{ account: ReturnType<typeof useMallSession>; modal?: boolean }>()
const emit = defineEmits<{ success: [] }>()
const { canLogin, busy, message, state, login, refresh, name } = props.account
const accountField = ref<HTMLInputElement>()
const passwordField = ref<HTMLInputElement>()
const revealed = ref(false)
const accountError = ref('')
const passwordError = ref('')

async function submit(): Promise<void> {
  const account = accountField.value
  const password = passwordField.value
  if (busy.value || !account || !password) return
  const id = account.value.trim()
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
  if (await result) emit('success')
}
</script>
<template>
  <img src="/refone-review.svg" alt="RefOne" class="mx-auto w-29" :class="{ 'sm:w-32': !modal }" />
  <h1 id="mall-title" class="mt-4 text-center text-[22px] font-semibold" :class="{ 'sm:text-[26px]': !modal }">{{ name ? '当前账号' : '账号登录' }}</h1>
  <p v-if="canLogin" class="mt-2 text-center text-sm text-muted-foreground">仅限模拟账号，请勿输入真实账号和密码。</p>
  <p role="status" class="text-center text-sm empty:hidden not-empty:mt-3">{{ message }}</p>
  <LoadingBlock :busy="busy && !state" class="mt-7"><div class="grid gap-8"><div v-for="i in 3" :key="i" class="h-12 rounded-lg bg-muted" /></div></LoadingBlock>
  <form v-if="canLogin" class="mt-7 grid gap-5" autocomplete="off" novalidate @submit.prevent="submit">
    <div class="grid min-w-0 gap-2">
      <label class="text-[15px] font-semibold" for="mall-login">RefOne 账号</label>
      <input id="mall-login" ref="accountField" required maxlength="180" autocapitalize="none" spellcheck="false" placeholder="请输入模拟账号"
        class="h-12 min-w-0 rounded-lg border border-input px-3.5 text-base" :disabled="busy" :aria-invalid="!!accountError"
        :aria-describedby="accountError ? 'account-error' : undefined" @input="accountError = ''" />
      <span v-if="accountError" id="account-error" role="alert" class="text-sm text-destructive">{{ accountError }}</span>
    </div>
    <div class="grid min-w-0 gap-2">
      <label class="text-[15px] font-semibold" for="mall-password">密码</label>
      <div class="relative min-w-0">
        <input id="mall-password" ref="passwordField" :type="revealed ? 'text' : 'password'" required maxlength="512" autocomplete="new-password"
          spellcheck="false" placeholder="请输入密码" class="h-12 w-full rounded-lg border border-input pr-13 pl-3.5 text-base" :disabled="busy"
          :aria-invalid="!!passwordError" :aria-describedby="passwordError ? 'password-error' : undefined" @input="passwordError = ''" />
        <Button type="button" variant="ghost" size="icon" class="absolute top-0.5 right-0.5 text-muted-foreground" :disabled="busy"
          :aria-label="revealed ? '隐藏密码' : '显示密码'" :title="revealed ? '隐藏密码' : '显示密码'" @click="revealed = !revealed">
          <component :is="revealed ? EyeOff : Eye" class="size-5" aria-hidden="true" />
        </Button>
      </div>
      <span v-if="passwordError" id="password-error" role="alert" class="text-sm text-destructive">{{ passwordError }}</span>
    </div>
    <BusyButton type="submit" class="mt-2 min-h-12 text-base font-semibold" :busy="busy" pending="登录中…">登录</BusyButton>
  </form>
  <Button v-else-if="!state && !busy" variant="outline" class="mt-5 w-full" @click="refresh">重新检查</Button>
  <p v-else-if="name" class="mt-4 text-center font-semibold">{{ name }}</p>
</template>
