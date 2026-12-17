<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, shallowRef, useId } from 'vue'
import { Button } from '@/components/ui/button'

type Decision = { title: string; detail: string; accept: string }
const dialog = ref<HTMLDialogElement>()
const options = shallowRef<Decision>()
const id = useId()
let resolve: ((answer: boolean) => void) | undefined
function finish(accepted = false) {
  dialog.value?.close()
  resolve?.(accepted)
  resolve = undefined
}
function ask(decision: Decision): Promise<boolean> {
  if (resolve || !dialog.value?.isConnected) return Promise.resolve(false)
  options.value = decision
  return new Promise<boolean>(done => {
    resolve = done
    void nextTick(() => {
      if (resolve !== done) return
      if (!dialog.value?.isConnected) return finish()
      dialog.value.showModal()
    })
  })
}
onBeforeUnmount(() => finish())
defineExpose({ ask })
</script>

<template>
  <dialog ref="dialog" role="alertdialog" :aria-labelledby="id" :aria-describedby="id + '-detail'" data-layer="dialog"
    class="m-auto max-h-[85dvh] w-11/12 max-w-sm overflow-auto rounded-xl border bg-card p-5 text-card-foreground shadow-lg backdrop:bg-black/40"
    @cancel.prevent="finish()" @close="!dialog?.open && finish()">
    <h2 :id="id" class="text-lg font-semibold">{{ options?.title }}</h2>
    <p :id="id + '-detail'" class="my-4 text-sm leading-relaxed">{{ options?.detail }}</p>
    <div class="flex flex-wrap justify-end gap-2">
      <Button type="button" autofocus variant="outline" @click="finish()">取消</Button>
      <Button type="button" @click="finish(true)">{{ options?.accept }}</Button>
    </div>
  </dialog>
</template>
