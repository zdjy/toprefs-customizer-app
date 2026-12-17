import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import type { SessionResult } from '@toprefs-customizer/contracts'
import { ApiRequestError } from '@/api/client'
import { session } from '@/api/mall'

// 路由切换后，新入口须等上次取消完成，不能读到撤销前的身份。
let cancelling: Promise<SessionResult | undefined> | undefined
const timeout = 15_000 // 与 API 客户端等待上限一致

/**
 * 商城会话的唯一状态源：登录、退出、取消、超时核对与身份提示都收敛在这里，
 * 通用 header、选品页、登录页与编辑器共用同一份结果，不再各持一份。
 */
export const useSessionStore = defineStore('session', () => {
  const state = ref<SessionResult>()
  const name = computed(() => state.value?.status === 'authenticated' ? state.value.name : '')
  const canLogin = computed(() => state.value?.status === 'guest' || state.value?.status === 'expired')
  const busy = ref(false)
  const message = ref('')
  let pending: AbortController | undefined
  let attempt: string | undefined

  function apply(result: SessionResult): void {
    state.value = result
    message.value = ''
    if (result.status === 'expired') message.value = '会话已过期，请重新登录。'
    if (result.status === 'unavailable') message.value = '商城登录暂不可用'
  }

  async function revoke(id: string, reason: string): Promise<void> {
    state.value = undefined
    busy.value = true
    message.value = '正在核对登录状态…'
    const task = session(AbortSignal.timeout(timeout), 'DELETE', undefined, id).catch(() => undefined)
    cancelling = task
    const result = await task
    if (cancelling === task) cancelling = undefined
    if (result) {
      apply(result)
      if (name.value) message.value = '其他窗口已切换账号，请核对当前身份。'
      else if (canLogin.value) message.value = reason
    } else {
      message.value = '未能确认取消结果，请重新检查登录状态。'
    }
    busy.value = false
  }

  function cancel(): void {
    if (!pending) return
    pending.abort()
    pending = undefined
    busy.value = false
    message.value = ''
    if (attempt) {
      const id = attempt
      attempt = undefined
      void revoke(id, '已取消登录。')
    }
  }

  async function run(method: 'GET' | 'POST' | 'DELETE', body?: { identifier: string; password: string }): Promise<boolean> {
    if (busy.value || (body && !canLogin.value)) return false
    const check = new AbortController()
    pending = check
    busy.value = true
    message.value = body ? '登录中…' : method === 'GET' ? '正在检查登录状态…' : '正在退出…'
    // 重新核对身份时保留上次结果，避免顶栏与页面在每次导航时闪烁；退出时仍先清空。
    if (method === 'DELETE') state.value = undefined
    try {
      if (cancelling) {
        const result = await cancelling
        if (check.signal.aborted) return false
        if (!result) {
          message.value = '未能确认取消结果，请重新检查登录状态。'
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
        message.value = '请检查模拟账号和密码，或该账号不可用。'
      } else if (body && error instanceof ApiRequestError && error.status === 429) {
        message.value = '登录次数过多，请等待 15 分钟后再试。'
      } else if (method === 'DELETE') {
        state.value = undefined
        message.value = '无法确认商城退出结果，请重新检查登录状态。'
      } else if (attempt) {
        const id = attempt
        attempt = undefined
        pending = undefined
        await revoke(id, '登录超时或连接中断，已核对登录状态，请重试。')
      } else {
        state.value = undefined
        message.value = '暂时无法确认登录状态，请重新检查。'
      }
      return false
    } finally {
      if (pending === check) {
        attempt = undefined
        pending = undefined
        busy.value = false
      }
    }
  }

  const refresh = () => run('GET')
  const logout = () => run('DELETE')
  const login = (account: string, password: string) => run('POST', { identifier: account, password })
  function notice(text: string): void {
    message.value = text
  }

  return { state, name, canLogin, busy, message, refresh, logout, login, cancel, notice }
})
