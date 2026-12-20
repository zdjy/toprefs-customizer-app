<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { Button } from '@/components/ui/button'
import { useNoticeChannel } from '@/components/ui/feedback/notice'
import LoginForm from './mall/LoginForm.vue'
import LoginSurface from './mall/LoginSurface.vue'
import { useMallSession } from './mall/useMallSession'

const router = useRouter()
const route = useRoute()
const notices = useNoticeChannel()
const account = useMallSession()

const target = computed(() => route.query.returnTo === '/my-designs' ? '/my-designs' : '/products')
const contextNote = computed(() => route.query.returnTo === '/my-designs' ? '登录后将返回「我的设计」' : '')

const sawLoginForm = ref(false)
const redirectFailed = ref(false)
const showAccountActions = computed(
  () => Boolean(account.name.value) && !account.busy.value && (sawLoginForm.value || redirectFailed.value || account.failureKind.value === 'account_switched'),
)
let redirecting = false

watch(account.canLogin, value => {
  if (value) sawLoginForm.value = true
}, { immediate: true })

async function navigateToTarget(announceLogin: boolean): Promise<void> {
  if (redirecting) return
  redirecting = true
  redirectFailed.value = false
  const destination = target.value
  let failure: unknown
  try {
    failure = await router.replace(destination)
  } catch (error) {
    failure = error
  }
  if (failure || router.currentRoute.value.path !== destination) {
    redirecting = false
    redirectFailed.value = true
    return
  }
  if (announceLogin) {
    await nextTick()
    notices.show({ key: 'login', text: '已登录' })
  }
}

function handleLoginSuccess(): void {
  void navigateToTarget(true)
}

watch([account.name, account.busy, account.failureKind], ([name, busy, kind]) => {
  if (!name || busy || redirecting || kind === 'account_switched') return
  if (!sawLoginForm.value) void navigateToTarget(false)
}, { immediate: true })
</script>
<template>
  <main>
    <LoginSurface>
      <LoginForm :account="account" :context-note="contextNote" show-guest-exit @success="handleLoginSuccess" />
      <div v-if="showAccountActions" class="mt-4 grid gap-2">
        <Button class="w-full" @click="navigateToTarget(false)">以当前账号继续</Button>
        <Button variant="outline" class="w-full" @click="account.logout">退出登录</Button>
      </div>
    </LoginSurface>
  </main>
</template>
