<script setup lang="ts">
import PlaneToken from './PlaneToken.vue'
const isles = [
  {x:59,y:67,s:.78,color:'#e87b61'},
  {x:311,y:112,s:.95,color:'#508ec5'},
  {x:233,y:143,s:.65,color:'#edb636'},
  {x:50,y:149,s:1,color:'#33917a'},
]
</script>
<template>
  <svg class="hero" viewBox="0 0 360 184" role="img" aria-label="海鸥号飞越四座海岛，虚线邮路通往下方">
    <rect width="360" height="184" fill="#bce4eb"/>
    <path d="M0 0H360V25Q300 38 232 25T90 30T0 27Z" fill="#d9f0ef"/>
    <g fill="#fffdf3">
      <path v-for="(t,i) in ['translate(7 25) scale(.62)','translate(103 32) scale(.83)','translate(245 72) scale(.55)','translate(102 147) scale(.48)']"
        :key="i" :transform="t" d="M0 0Q1-10 15-10C17-32 47-37 53-16Q72-21 77-7Q91-8 93 0Z"/>
    </g>
    <g stroke="#73bdca" stroke-width="2" fill="none" stroke-linecap="round">
      <path v-for="(t,i) in ['18 100','92 111','207 23','278 155','321 63','125 56','146 163']" :key="i"
        :transform="'translate('+t+')'" d="M0 0q4 4 8 0q4 4 8 0M9 6h9"/>
    </g>
    <g v-for="({x,y,s,color},i) in isles" :key="i" :transform="'translate('+x+' '+y+') scale('+s+')'">
      <path d="M-43 0Q-38-13-22-12Q-5-25 15-14Q35-17 36-5Q54 9 27 14Q12 22-8 15Q-36 20-43 0" fill="#76c6cb" stroke="#f6fffa" stroke-width="2"/>
      <path d="M-38 0Q-36-10-18-11Q-2-22 14-12Q32-14 33-3Q45 7 21 11Q-30 17-38 0" fill="#efc987"/>
      <path d="M-36-3Q-28-14-13-14Q0-23 17-12Q30-13 34-3Q24 8 5 5Q-22 11-36-3" fill="#fff1bf"/>
      <path d="M-27-5Q-20-15-10-14Q5-24 22-10Q26 0 9-1Q-9 4-27-5" :fill="color"/>
      <g v-if="i===1" stroke="#19334a" stroke-width="1.8" stroke-linejoin="round">
        <path d="M-9-5L-5-37H5L9-5Z" fill="#fff9e9"/>
        <path d="M-6-30H6L7-22H-7ZM-8-15H8L9-7H-9Z" fill="#d94b42" stroke="none"/>
        <path d="M-5-37V-45H5V-37M-8-37H8M-8-45L0-51L8-45Z" fill="#ffd563"/>
      </g>
      <g v-else-if="i===3">
        <path v-for="n in 3" :key="n" :transform="'translate('+(n-2)*15+' '+(n===2?-10:0)+')'"
          d="M-2-4V-11H-11L-5-21H-9L0-38L9-21H5L11-11H2V-4Z" fill="#176b60" stroke="#fff4cf" stroke-width="1.3"/>
      </g>
      <g v-else stroke="#19334a" stroke-width="2" stroke-linejoin="round">
        <path d="M-14-5V-24H13V-5Z" fill="#fff9e9"/>
        <path d="M-19-22L-6-34H7L18-22Z" :fill="color"/>
        <path d="M-7-5V-15H-1V-5M4-15H9" fill="#19334a"/>
      </g>
    </g>
    <path d="M177 184C195 138 120 129 125 88C129 55 175 73 150 95C131 112 106 68 183 60"
      stroke="#19334a" stroke-width="2.6" stroke-dasharray="6 7" stroke-linecap="round" fill="none"/>
    <PlaneToken x="158" y="14" seat="A" :rotation="68" :size="88" elevated/>
    <g transform="translate(315 32) rotate(-13)" fill="none" stroke="#a83731" stroke-width="1.8" opacity=".86">
      <circle r="26"/><circle r="22" stroke-dasharray="2 2"/>
      <path d="M-14-9H14V9H-14ZM-14-9L0 2L14-9M-14 9L-4-1M14 9L4-1"/>
      <path v-for="n in 3" :key="n" :transform="'translate(0 '+(n-2)*6+')'" d="M-26 0Q-35-5-43 0T-60 0"/>
    </g>
  </svg>
</template>
<style scoped>
.hero { display:block; width:100%; max-height:26dvh; border-radius:14px }
</style>
