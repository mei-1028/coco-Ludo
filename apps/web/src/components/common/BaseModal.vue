<script setup lang="ts">
import { ref, watch, onBeforeUnmount } from 'vue'
import AppIcon from './AppIcon.vue'
const props = withDefaults(defineProps<{open?:boolean; modelValue?:boolean; title?:string; closable?:boolean}>(),
  {open:undefined, modelValue:undefined, title:'详情', closable:true})
const emit = defineEmits<{close:[]; 'update:modelValue':[boolean]; 'update:open':[boolean]}>()
const dialog = ref<HTMLDialogElement>()
function dismiss() {
  if (!props.closable) return
  emit('update:modelValue',false)
  emit('update:open',false)
  emit('close')
}
watch(() => [dialog.value, props.open, props.modelValue], () => {
  const el = dialog.value
  if (!el) return
  const shouldOpen = props.open ?? props.modelValue ?? true
  if (shouldOpen) {
    if (!el.open) el.showModal()
  } else if (el.open) {
    el.close()
  }
}, {flush:'post'})
onBeforeUnmount(() => dialog.value?.close())
</script>
<template>
  <dialog ref="dialog" :aria-label="title" @cancel.prevent="dismiss" @click.self="dismiss">
    <section>
      <header><h2>{{ title }}</h2><button v-if="closable" aria-label="关闭" @click="dismiss" type="button"><AppIcon name="x"/></button></header>
      <slot/>
      <footer v-if="$slots.footer"><slot name="footer"/></footer>
    </section>
  </dialog>
</template>
<style scoped>
dialog { padding:0; border:0; margin:auto auto 0; width:min(100%,var(--app-max-width)); max-width:100%;
  max-height:90dvh; border-radius:24px 24px 0 0; background:var(--color-surface); color:var(--ink);
  box-shadow:var(--shadow-modal); overscroll-behavior:contain }
dialog::backdrop { background:var(--color-overlay) }
section { padding:10px max(18px,var(--safe-right)) calc(20px + var(--safe-bottom)) max(18px,var(--safe-left)) }
header { display:flex; align-items:center; justify-content:space-between; margin-bottom:12px }
h2 { font-size:1.25rem }
button { display:grid; place-items:center }
footer { margin-top:18px }
:global(body:has(dialog[open])) { overflow:hidden }
</style>
