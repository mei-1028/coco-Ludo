<script setup lang="ts">
withDefaults(defineProps<{size?:number}>(),{size:96})
</script>
<template>
  <svg viewBox="0 0 120 88" :width="size" :height="size*88/120" role="img" aria-label="财富中心">
    <g fill="#eac171" stroke="#694919" stroke-width="2" stroke-linejoin="round">
      <path d="M60 27H2L11 39H19L26 49H34L41 58H79L86 49H94L101 39H109L118 27Z"/>
      <path d="M8 33H112M15 39H105M25 46H95"/>
      <circle cx="60" cy="44" r="39"/>
      <circle cx="60" cy="44" r="33" fill="#20384d"/>
      <circle cx="60" cy="44" r="30" stroke="#f8d78d" stroke-dasharray="1 4" fill="none"/>
      <path d="M38 37L60 23L82 37ZM40 60H80V65H40Z" fill="#fff1bb" stroke="#b8862d"/>
      <path v-for="x in [44,53,62,71]" :key="x" :d="'M'+x+' 40h5v17h-5z'" stroke="none"/>
      <path d="M60 27l4 5-4 3-4-3Z"/>
    </g>
  </svg>
</template>
