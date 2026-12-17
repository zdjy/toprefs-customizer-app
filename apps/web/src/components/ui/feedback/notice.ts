import { inject, onScopeDispose, provide, shallowRef, type InjectionKey } from 'vue'

type Notice = { key: string; text: string; action?: { label: string; run: () => void } }
const notices: InjectionKey<ReturnType<typeof provideNotices>> = Symbol('app-notices')

export function provideNotices() {
  const current = shallowRef<Notice>()
  function dismiss() { current.value = undefined }
  function show(item: Notice) {
    if (current.value?.key !== item.key) current.value = item
  }
  const channel = { current, dismiss, show }
  provide(notices, channel)
  return channel
}

export function useNotice() {
  const channel = inject(notices)
  if (!channel) throw new Error('Missing notice provider')
  let active = true
  let owned: Notice | undefined
  function dismiss() {
    if (channel && channel.current.value === owned) channel.dismiss()
    owned = undefined
  }
  onScopeDispose(() => {
    active = false
    dismiss()
  })
  return {
    dismiss,
    toast(key: string, text: string) {
      if (active) channel.show({ key, text })
    },
    snackbar(key: string, text: string, action: NonNullable<Notice['action']>) {
      if (!active) return
      dismiss()
      owned = { key, text, action }
      channel.show(owned)
    },
  }
}

export function useNoticeChannel() {
  const channel = inject(notices)
  if (!channel) throw new Error('Missing notice provider')
  return channel
}
