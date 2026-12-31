<script setup lang="ts">
import { computed } from 'vue'
import { SEAT_META } from '@ludo/rules'
import { islandsFrame, type IslandsFlight } from '../../composables/useIslandsAnimator'
import { PlaneToken } from '../common'

const props = defineProps<{ flight: IslandsFlight }>()
const plan = computed(() => props.flight.plan)
const frame = computed(() => islandsFrame(plan.value, props.flight.elapsed.value))
const ink = computed(() => SEAT_META[plan.value.mover.seat].colorHex)
</script>

<template>
  <g class="animating-planes" pointer-events="none" aria-hidden="true">
    <g v-if="frame.trail" fill="none" stroke-linecap="round" :opacity="frame.trailOpacity">
      <path :d="frame.trail" stroke="#fff9e9" stroke-width="19" />
      <path :d="frame.trail" :stroke="ink" stroke-width="10" stroke-dasharray="19 16" />
    </g>
    <g v-if="frame.pulse" :transform="`translate(${plan.target.x} ${plan.target.y})`"
       fill="none" :opacity="1 - frame.pulse">
      <template v-if="plan.delivered">
        <circle :r="66 + frame.pulse * 78" stroke="#d94b42" stroke-width="11" />
        <circle :r="50 + frame.pulse * 78" stroke="#d94b42" stroke-width="6" stroke-dasharray="12 9" />
      </template>
      <template v-else>
        <circle :r="34 + frame.pulse * 65" :stroke="ink" stroke-width="9" />
        <circle :r="43 + frame.pulse * 65" stroke="#fff9e9" stroke-width="6" />
        <circle v-if="plan.victims.length" :r="58 + frame.pulse * 102"
                stroke="#f2a324" stroke-width="22" stroke-dasharray="9 22" />
      </template>
    </g>
    <g v-for="p in frame.planes" :key="p.planeId"
       :transform="`translate(${p.x} ${p.y}) scale(${p.scale}) translate(${-p.size / 2} ${-p.size / 2})`">
      <PlaneToken :seat="p.seat" :size="p.size" :badge="p.badge" :rotation="p.rotation" :elevated="p.elevated" />
    </g>
  </g>
</template>
