<script setup lang="ts">
import { computed } from 'vue'
import { icons } from '../../assets/icons'
const props = withDefaults(defineProps<{
  name: string
  size?: number | string
  strokeWidth?: number
  ariaLabel?: string
}>(), { size: 24, strokeWidth: 2 })
const aliases = new Map([['alert-triangle','triangle-alert'], ['home','house']])
const nodes = computed(() => {
  const key = aliases.get(props.name) ?? props.name
  return Object.prototype.hasOwnProperty.call(icons,key) ? icons[key] : icons['circle-help']
})
</script>
<template>
  <svg :width="size" :height="size" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    :stroke-width="strokeWidth" stroke-linecap="round" stroke-linejoin="round"
    :aria-label="ariaLabel" :aria-hidden="!ariaLabel" :role="ariaLabel ? 'img' : undefined">
    <component v-for="([tag,attrs],i) in nodes" :key="i" :is="tag" v-bind="attrs" />
  </svg>
</template>
