<script setup lang="ts">
import { ref, watch } from 'vue'
import AppIcon from './AppIcon.vue'
const props = withDefaults(defineProps<{message:string; duration?:number; type?:'info'|'success'|'error'}>(),
  {duration:2600,type:'info'})
const emit = defineEmits<{close:[]}>()
const visible = ref(false)
watch(() => [props.message,props.duration], (_,__,cleanup) => {
  visible.value = !!props.message
  if (!visible.value || props.duration<=0) return
  const timer = setTimeout(() => { visible.value=false; emit('close') }, props.duration)
  cleanup(() => clearTimeout(timer))
},{immediate:true})
</script>
<template>
  <Teleport to="body">
    <div role="status" aria-live="polite" class="toast">
      <span v-if="visible"><AppIcon :name="type==='error'?'triangle-alert':type==='success'?'check':'info'" :size="19"/>{{ message }}</span>
    </div>
  </Teleport>
</template>
<style scoped>
.toast { position:fixed; inset:calc(var(--safe-top) + 12px) 12px auto; pointer-events:none; z-index:var(--z-toast); text-align:center }
span { display:inline-flex; align-items:center; gap:8px; max-width:min(100%,420px); text-align:left; padding:10px 16px;
  border-radius:16px; background:var(--ink); color:white; box-shadow:var(--shadow-float); overflow-wrap:anywhere }
svg { flex:none; color:#ffdc86 }
</style>
