import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import type { SessionResult } from '@toprefs-customizer/contracts'
import { ApiRequestError } from '@/api/client'
import { session } from '@/api/mall'

// 路由切换后，新入口须等上次取消完成，不能读到撤销前的身份。
let cancelling: Promise<SessionResult | undefined> | undefined
const timeout = 15_000 // 与 API 客户端等待上限一致

export type SessionActivity = 'idle' | 'checking' | 'submitting' | 'revoking' | 'loggingOut'
export type SessionFeedbackTone = 'idle' | 'pending' | 'info' | 'warn' | 'error' | 'success'
export type SessionFailureKind =
  | 'none'
  | 'credentials'
  | 'rate_limited'
  | 'expired'
  | 'timeout'
  | 'unavailable'
  | 'network'
  | 'cancelled'
  | 'account_switched'
  | 'logout_unknown'
  | 'cancel_unknown'

const transientKinds = new Set<SessionFailureKind>(['credentials', 'rate_limited', 'timeout', 'cancelled'])

/**
 * 商城会话的唯一状态源：登录、退出、取消、超时核对与身份提示都收敛在这里，
 * 通用 header、选品页、登录页与编辑器共用同一份结果，不再各持一份。
 */
export const useSessionStore = defineStore('session', () => {
  const state = ref<SessionResult>()
  const name = computed(() => state.value?.status === 'authenticated' ? state.value.name : '')
  const canLogin = computed(() => state.value?.status === 'guest' || state.value?.status === 'expired')
  const busy = ref(false)
  const activity = ref<SessionActivity>('idle')
  const message = ref('')
  const hint = ref('')
  const tone = ref<SessionFeedbackTone>('idle')
  const failureKind = ref<SessionFailureKind>('none')
  let pending: AbortController | undefined
  let attempt: string | undefined

  function setFeedback(
    nextTone: SessionFeedbackTone,
    nextMessage: string,
    nextHint = '',
    nextKind: SessionFailureKind = 'none',
  ): void {
    tone.value = nextTone
    message.value = nextMessage
    hint.value = nextHint
    failureKind.value = nextKind
  }

  function clearFeedback(): void {
    if (!transientKinds.has(failureKind.value)) return
    if (state.value?.status === 'expired') {
      setFeedback('warn', '会话已过期，请重新登录。', '输入原模拟账号与密码即可恢复会话。', 'expired')
    } else {
      setFeedback('idle', '')
    }
  }

  function apply(result: SessionResult): void {
    state.value = result
    if (result.status === 'expired') {
      setFeedback('warn', '会话已过期，请重新登录。', '输入原模拟账号与密码即可恢复会话。', 'expired')
      return
    }
    if (result.status === 'unavailable') {
      setFeedback('warn', '商城登录暂不可用', '本机模拟登录未开启或服务暂不可达，可稍后重新检查。', 'unavailable')
      return
    }
    setFeedback('idle', '')
  }

  async function revoke(id: string, reason: string, reasonTone: SessionFeedbackTone, reasonHint: string, kind: SessionFailureKind): Promise<void> {
    state.value = undefined
    busy.value = true
    activity.value = 'revoking'
    setFeedback('pending', '正在核对登录状态…')
    const task = session(AbortSignal.timeout(timeout), 'DELETE', undefined, id).catch(() => undefined)
    cancelling = task
    const result = await task
    if (cancelling === task) cancelling = undefined
    if (result) {
      apply(result)
      if (name.value) setFeedback('warn', '其他窗口已切换账号，请核对当前身份。', '继续操作前请确认上方账号归属。', 'account_switched')
      else if (canLogin.value) setFeedback(reasonTone, reason, reasonHint, kind)
    } else {
      setFeedback('warn', '未能确认取消结果，请重新检查登录状态。', '请点击“重新检查”核对当前会话是否已结束。', 'cancel_unknown')
    }
    activity.value = 'idle'
    busy.value = false
  }

  function cancel(): void {
    if (!pending) return
    const wasChecking = activity.value === 'checking'
    pending.abort()
    pending = undefined
    busy.value = false
    activity.value = 'idle'
    if (wasChecking) state.value = undefined
    setFeedback('idle', '')
    if (attempt) {
      const id = attempt
      attempt = undefined
      void revoke(id, '已取消登录。', 'info', '本次登录尝试已撤销，可重新输入账号登录。', 'cancelled')
    }
  }

  async function run(method: 'GET' | 'POST' | 'DELETE', body?: { identifier: string; password: string }): Promise<boolean> {
    if (busy.value || (body && !canLogin.value)) return false
    const check = new AbortController()
    pending = check
    busy.value = true
    activity.value = body ? 'submitting' : method === 'GET' ? 'checking' : 'loggingOut'
    setFeedback('pending', body ? '登录中…' : method === 'GET' ? '正在检查登录状态…' : '正在退出…')
    // 重新核对身份时保留上次结果，避免顶栏与页面在每次导航时闪烁；退出时仍先清空。
    if (method === 'DELETE') state.value = undefined
    try {
      if (cancelling) {
        const result = await cancelling
        if (check.signal.aborted) return false
        if (!result) {
          setFeedback('warn', '未能确认取消结果，请重新检查登录状态。', '请点击“重新检查”核对当前会话。', 'cancel_unknown')
          return false
        }
      }
      if (body) attempt = crypto.randomUUID()
      const signal = AbortSignal.any([check.signal, AbortSignal.timeout(timeout)])
      const result = await session(signal, method, body, attempt)
      if (pending !== check) return false
      if (signal.aborted) throw new Error('登录状态核对超时')
      apply(result)
      return result.status === 'authenticated'
    } catch (error) {
      if (pending !== check) return false
      if (body && error instanceof ApiRequestError && error.status === 401) {
        setFeedback('error', '请检查模拟账号和密码，或该账号不可用。', '账号已保留，密码已清空，请核对后重试。', 'credentials')
      } else if (body && error instanceof ApiRequestError && error.status === 429) {
        setFeedback('error', '登录次数过多，请等待 15 分钟后再试。', '连续失败次数已达上限，可稍后重试或改用其他模拟账号。', 'rate_limited')
      } else if (method === 'DELETE') {
        state.value = undefined
        setFeedback('warn', '无法确认商城退出结果，请重新检查登录状态。', '请点击“重新检查”确认当前账号是否已退出。', 'logout_unknown')
      } else if (attempt) {
        const id = attempt
        attempt = undefined
        pending = undefined
        await revoke(id, '登录超时或连接中断，已核对登录状态，请重试。', 'warn', '本次登录未生效，账号已保留，请重新输入密码后再试。', 'timeout')
      } else {
        state.value = undefined
        setFeedback('warn', '暂时无法确认登录状态，请重新检查。', '网络连接中断或服务暂未响应，请点击下方按钮重试。', 'network')
      }
      return false
    } finally {
      if (pending === check) {
        attempt = undefined
        pending = undefined
        activity.value = 'idle'
        busy.value = false
      }
    }
  }

  const refresh = () => run('GET')
  const logout = () => run('DELETE')
  const login = (account: string, password: string) => run('POST', { identifier: account, password })
  function notice(text: string): void {
    if (!text) setFeedback('idle', '')
    else setFeedback('info', text)
  }

  return { state, name, canLogin, busy, activity, message, hint, tone, failureKind, refresh, logout, login, cancel, notice, clearFeedback }
})
