<script setup lang="ts">
import { RouterView } from 'vue-router'
import { ToastBar } from './components/common'
import { useToast } from './composables/useToast'

const toast = useToast()
</script>

<template>
  <div class="app-shell">
    <RouterView />
    <ToastBar :message="toast.message.value" :type="toast.type.value" @close="toast.clear" />
  </div>
</template>
