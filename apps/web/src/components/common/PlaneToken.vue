<script setup lang="ts">
import { computed } from 'vue'
type Seat = 'A'|'B'|'C'|'D'
const props = withDefaults(defineProps<{
  seat:Seat
  theme?:'islands'|'trade'
  badge?:string|number
  selected?:boolean
  elevated?:boolean
  size?:number
  rotation?:number
  compact?:boolean
}>(), {theme:'islands', size:40, rotation:0})
const islands = {
  A:'M25 18Q25 5 32 4Q39 5 39 18L55 19Q60 20 60 26V34Q59 37 54 36L38 34L36 46L45 51V57L32 55L19 57V51L28 46L26 34L10 36Q4 37 4 32V25Q4 20 9 19Z',
  B:'M32 4Q38 8 38 20L59 37V44L37 35L36 45L46 55V60L32 54L18 60V55L28 45L27 35L5 44V37L26 20Q26 8 32 4Z',
  C:'M32 3Q38 12 39 26L52 29L55 41L38 37L36 48L43 52V57H21V52L28 48L26 37L9 41L12 29L25 26Q26 12 32 3Z',
  D:'M26 20Q26 6 32 5Q38 6 38 20L59 22V31L50 32V49Q46 56 42 49V32H37L35 47L44 54V58H20V54L29 47L27 32H22V49Q18 56 14 49V32L5 31V22Z',
}
const trade = {
  A:'M26 10H38L39 23L58 26V38L38 34L36 47L46 51V57H18V51L28 47L26 34L6 38V26L25 23Z M15 6H49V10H15Z',
  B:'M20 39C9 20 21 4 32 4S55 20 44 39L53 51L37 48L35 59H29L27 48L11 51Z',
  C:'M19 15Q32 1 45 15L46 33L37 41L35 52H44V57H20V52H29L27 41L18 33Z M11 15H15V41H11Z M49 15H53V41H49Z',
  D:'M32 3Q37 9 38 23L59 43L58 48L38 39L36 47L44 57L32 54L20 57L28 47L26 39L6 48L5 43L26 23Q27 9 32 3Z',
}
const shape = computed(() => (props.theme==='trade'?trade:islands)[props.seat])
const label = computed(() => props.badge ?? (props.theme==='trade'?props.seat:''))
const names = { islands:['海鸥号','雨燕号','蜂鸟号','信天翁号'], trade:['螺旋桨机','飞艇','旋翼机','喷气机'] }
const marks = {A:'M10 27a4 4 0 1 0 8 0a4 4 0 1 0-8 0', B:'M11 38l8-8v6Z', C:'M13 34l5-4 5 4-5 4Z',D:'M12 23h7v7h-7Z'}
</script>
<template>
  <svg :width="size" :height="size" viewBox="0 0 64 64" role="img" style="overflow:visible"
    :aria-label="names[theme]['ABCD'.indexOf(seat)]+' '+label+(selected?' 已选中':'')">
    <g :transform="'rotate('+rotation+' 32 32)'" stroke-linejoin="round">
      <path :d="shape" class="shadow" :class="{lift:elevated}" fill="#163144" opacity=".27"/>
      <path v-if="selected" :d="shape" stroke="#19334a" stroke-width="12"/>
      <path :d="shape" stroke="#fff9e9" :stroke-width="selected?9:6"/>
      <path :d="shape" :fill="'var(--seat-'+(theme==='trade'?'t-':'')+seat.toLowerCase()+')'" stroke="#19334a" :stroke-width="seat==='C'?4:3"/>
      <path v-if="theme==='trade' && seat==='B'" d="M32 6Q13 23 32 47Q51 23 32 6" fill="#fff1bd" stroke="#19334a" stroke-width="2"/>
      <path v-else-if="theme==='trade' && seat==='C'" d="M9 8L55 44M9 44L55 8" stroke="#19334a" stroke-width="5" stroke-linecap="round"/>
      <path v-else d="M32 7L37 28L32 51Z" fill="#142338" opacity=".22"/>
      <path v-if="theme==='islands'" :d="marks[seat]" fill="#fff9e9" :stroke="seat==='C'?'#19334a':'none'"/>
      <path v-if="!compact" d="M26 18Q32 12 38 18L37 22Q32 19 27 22Z" fill="#19334a" stroke="#fff9e9" stroke-width="1.5"/>
    </g>
    <g v-if="label!==''" :transform="theme==='trade'?'translate(32 32)':'translate(48 47)'">
      <circle :r="size<=24?16:13" fill="#19334a" stroke="#fff9e9" stroke-width="2.5"/>
      <text y=".35em" text-anchor="middle" fill="white" font-weight="900" :font-size="String(label).length>1?16:size<=24?25:20">{{ label }}</text>
    </g>
  </svg>
</template>
<style scoped>
.shadow { transform-origin:32px 32px; transform:translate(1px,3px); transition:transform 180ms ease-out }
.lift { transform:translate(4px,10px) scale(.84) }
</style>
