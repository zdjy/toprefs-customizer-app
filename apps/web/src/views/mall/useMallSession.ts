import { onBeforeUnmount, onMounted } from 'vue'
import { storeToRefs } from 'pinia'
import { useNotice } from '@/components/ui/feedback/notice'
import { useSessionStore } from '@/stores/session'

/**
 * 组件侧入口：状态与动作来自共享的会话 store，这里只负责挂载时核对身份、
 * 卸载时取消在途登录，保留原有调用方的 ref 形状。
 */
export function useMallSession() {
  const store = useSessionStore()
  const { state, name, canLogin, busy, activity, message, hint, tone, failureKind } = storeToRefs(store)
  const { refresh, login, cancel, notice, clearFeedback } = store
  const feedback = useNotice()
  async function logout() {
    if (busy.value || !name.value) return
    await store.logout()
    if (state.value?.status === 'guest') feedback.toast('logout', '已退出登录')
  }
  onMounted(refresh)
  onBeforeUnmount(cancel)
  return { state, name, canLogin, busy, activity, message, hint, tone, failureKind, refresh, logout, login, cancel, notice, clearFeedback }
}
