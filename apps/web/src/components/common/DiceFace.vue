<script setup lang="ts">
withDefaults(defineProps<{
  value: 1|2|3|4|5|6|null
  rolling?: boolean
  size?: number
  accent?: 'islands'|'trade'
}>(), { size:48, accent:'islands' })
const dots = {1:[4],2:[2,6],3:[2,4,6],4:[0,2,6,8],5:[0,2,4,6,8],6:[0,2,3,5,6,8]}
</script>
<template>
  <svg :width="size" :height="size" viewBox="0 0 48 48" role="img" :aria-label="value ? value+'点' : '待掷骰'"
    :class="{rolling}" :color="accent==='trade'?'#79521f':'#19334a'">
    <rect x="2" y="4" width="44" height="43" rx="10" fill="#c8a675" stroke="currentColor" stroke-width="2"/>
    <rect x="2" y="1" width="44" height="42" rx="10" fill="#fff8e6" stroke="currentColor" stroke-width="2"/>
    <rect x="5" y="4" width="38" height="36" rx="7" fill="none" stroke="#e7d4ac"/>
    <path d="M7 13Q7 6 14 6H32" fill="none" stroke="white" stroke-width="2"/>
    <g v-if="value" :fill="value===1||value===4?'#c53a31':'currentColor'">
      <circle v-for="i in dots[value]" :key="i" :cx="13+i%3*11" :cy="11+Math.floor(i/3)*11" :r="value===1?6:3.7"/>
    </g>
    <text v-else x="24" y="30" fill="currentColor" font-size="23" font-weight="900" text-anchor="middle">?</text>
  </svg>
</template>
<style scoped>
.rolling { animation: tumble 280ms ease-out }
@keyframes tumble {
  0% { transform: rotate(-100deg) scale(.8) }
  48% { transform: translateY(-5px) rotate(-36deg) scale(1.04) }
  82% { transform: rotate(6deg) }
}
</style>
