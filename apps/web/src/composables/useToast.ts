import { readonly, ref } from 'vue'

export type ToastType = 'info' | 'success' | 'error'

const message = ref('')
const type = ref<ToastType>('info')
const seq = ref(0)

export function useToast() {
  function show(msg: string, toastType: ToastType = 'info') {
    message.value = ''
    seq.value += 1
    // Trigger reactivity even for identical consecutive messages
    queueMicrotask(() => {
      type.value = toastType
      message.value = msg
    })
  }

  function clear() {
    message.value = ''
  }

  return {
    message: readonly(message),
    type: readonly(type),
    seq: readonly(seq),
    show,
    info: (msg: string) => show(msg, 'info'),
    success: (msg: string) => show(msg, 'success'),
    error: (msg: string) => show(msg, 'error'),
    clear,
  }
}
