<script setup lang="ts">
withDefaults(defineProps<{count:number; highlight?:boolean; size?:number}>(),{size:64})
</script>
<template>
  <svg :width="size" :height="size/2" viewBox="0 0 64 32" role="img" :aria-label="'风票剩余'+count+'张'"
    :class="{'animate-stamp':highlight}" :color="count?'#19334a':'#53616a'">
    <path d="M2 4H62V8a2 2 0 0 0 0 4v1a3 3 0 0 0 0 6v1a2 2 0 0 0 0 4v4H2v-4a2 2 0 0 0 0-4v-1a3 3 0 0 0 0-6v-1a2 2 0 0 0 0-4Z"
      :fill="highlight?'#ffda68':count?'#fff0b6':'#e6e9e9'" stroke="currentColor" stroke-width="2"/>
    <path d="M36 5V28" stroke="currentColor" stroke-dasharray="3 2"/>
    <path d="M9 14H25a3 3 0 1 0-3-3M13 18H27a3 3 0 1 1-3 3M10 22h8" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/>
    <text x="48" y="22" text-anchor="middle" font-size="17" font-weight="900" fill="currentColor">{{ count }}</text>
  </svg>
</template>
