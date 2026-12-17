import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { ApiRequestError } from '@/api/client'
import { fetchHealth, type HealthReport } from '@/api/health'

export type HealthLoadState = 'loading' | 'ready' | 'unreachable'

/**
 * 运行状态页的唯一状态源：读取、失败归类与刷新都收敛在这里，
 * 视图只负责展示，后续页面可复用同一 store 而不重复请求逻辑。
 */
export const useHealthStore = defineStore('health', () => {
  const state = ref<HealthLoadState>('loading')
  const report = ref<HealthReport | null>(null)
  const failureTitle = ref('读取运行状态失败')
  const failureDetail = ref('')
  const refreshing = computed(() => state.value === 'loading')

  let generation = 0
  async function load(): Promise<void> {
    const current = ++generation
    state.value = 'loading'
    try {
      const result = await fetchHealth()
      if (current !== generation) return
      report.value = result
      failureDetail.value = ''
      state.value = 'ready'
    } catch (error) {
      if (current !== generation) return
      report.value = null
      failureTitle.value =
        error instanceof ApiRequestError && error.code === 'network_error' ? '无法连接运行服务' : '读取运行状态失败'
      failureDetail.value = error instanceof Error ? error.message : '未知错误'
      state.value = 'unreachable'
    }
  }

  return { state, report, failureTitle, failureDetail, refreshing, load }
})
