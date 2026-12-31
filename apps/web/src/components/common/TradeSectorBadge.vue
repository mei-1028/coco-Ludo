<script setup lang="ts">
import { computed } from 'vue'
import AppIcon from './AppIcon.vue'
const sectors = {
  mech:['机务','cog'], cargo:['货运','package'], finance:['金融','coins'], tour:['旅游','compass'],
} as const
type SectorKey = keyof typeof sectors
type SectorAlias = SectorKey | 'maintenance' | 'tourism'
const props = withDefaults(defineProps<{
  sector:SectorAlias
  level?:number
  size?:number
  owner?:'A'|'B'|'C'|'D'|null
  compact?:boolean
  occupied?:boolean
}>(), {size:42, level:0})
const norm = computed<SectorKey>(() =>
  props.sector === 'maintenance' ? 'mech' : props.sector === 'tourism' ? 'tour' : props.sector
)
</script>
<template>
  <svg :width="size" :height="size" viewBox="0 0 42 42" role="img"
    :aria-label="sectors[norm][0]+' L'+level+(owner?' 业主'+owner:'')"
    :color="'var(--trade-'+norm+'-ink)'">
    <path d="M1 1H20V12L11 19L1 13Z" fill="currentColor"/>
    <AppIcon x="3" y="1" :size="15" color="white" :name="sectors[norm][1]" :stroke-width="2.5"/>
    <g v-if="owner">
      <path d="M26 1H41V19L33 15L26 19Z" fill="#19334a"/>
      <text x="33.5" y="13" font-size="13" font-weight="900" text-anchor="middle" fill="white">{{ owner }}</text>
    </g>
    <g v-if="!occupied" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" fill="#fdfbf5">
      <path v-if="compact || size<=34" :d="['M9 31H33', 'M12 32V26L21 21L30 26V32Z', 'M9 32V25H17V20H25V25H33V32Z', 'M7 32V26H14V21H18V16H24V21H28V26H35V32Z'][level]" fill="currentColor"/>
      <path v-else-if="level===0" d="M8 31L15 26H28L34 31Z" stroke-dasharray="3 2"/>
      <path v-else-if="level===1" d="M11 33V26L21 21L31 26V33ZM17 33V28H25V33"/>
      <path v-else-if="level===2" d="M8 33V24H16V19H26V24H34V33ZM16 24V33M26 24V33M19 23H23M19 27H23"/>
      <path v-else d="M6 33V26H13V21H17V16H25V21H29V26H36V33ZM21 16V11M13 25V33M29 25V33M17 22H25M17 26H25M17 30H25"/>
    </g>
    <rect v-for="i in 3" :key="i" :x="3+(i-1)*13" y="36" width="10" height="4" rx="1"
      :fill="i<=level?'currentColor':'#fff'" stroke="currentColor" :stroke-width="compact||size<=34?1.4:1"/>
  </svg>
</template>

