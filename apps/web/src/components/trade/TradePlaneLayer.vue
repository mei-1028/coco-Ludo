<script setup lang="ts">
import { computed } from 'vue'
import type { Seat, TradeState } from '@ludo/rules'
import { usePreferences } from '../../composables/usePreferences'
import { mix } from '../../utils/flight'
import { runwayHeading, tradeCenter, tradeFrame, type TradeFlight } from '../../utils/tradeFlight'
import { PlaneToken } from '../common'

const props = defineProps<{ state: TradeState; cellSize: number; flight?: TradeFlight | null }>()
const { reducedMotion } = usePreferences()
const plan = computed(() => props.flight?.plan)
const frame = computed(() => props.flight && tradeFrame(props.flight.plan, props.flight.elapsed.value))
const ink = computed(() => plan.value && `var(--seat-t-${plan.value.seat.toLowerCase()})`)

function slot(group: Seat[], seat: Seat) {
  const index = group.indexOf(seat)
  const span = props.cellSize * 0.16
  if (group.length < 2 || index < 0) return { x: 0, y: 0, size: props.cellSize / 2 + 8 }
  const x = group.length === 3 && index === 2 ? 0 : index % 2 === 0 ? -span : span
  const y = group.length === 2 ? -x * 0.65 : index < 2 ? -span : span
  return { x, y, size: props.cellSize / 2 + 4 }
}

const layout = computed(() => {
  const { activeSeats, players } = props.state
  const flight = plan.value
  const start = (s: Seat) => s === flight?.seat ? flight.origin : players[s].position
  return activeSeats.map(seat => {
    const index = players[seat].position
    const from = activeSeats.filter(s => start(s) === start(seat))
    const to = activeSeats.filter(s => players[s].position === index)
    const parked = to.filter(s => s !== flight?.seat)
    return {
      seat, index, center: tradeCenter(index),
      before: slot(from, seat), inAir: slot(parked, seat), after: slot(to, seat),
      parkedCount: parked.length, finalCount: to.length,
      showCount: parked[0] === seat || (!parked.length && to[0] === seat),
    }
  })
})

const tokens = computed(() => layout.value.map(p => {
  const f = frame.value
  const moving = p.seat === plan.value?.seat && f
  const point = moving || p.center
  const interp = (key: 'x' | 'y' | 'size') => f
    ? mix(mix(p.before[key], p.inAir[key], f.leaving), p.after[key], f.arriving)
    : p.after[key]
  const size = interp('size')
  const x = point.x * props.cellSize + interp('x') - size / 2
  const y = point.y * props.cellSize + interp('y') - size / 2
  return {
    seat: p.seat, size,
    rotation: reducedMotion.value ? 0 : moving ? moving.rotation : runwayHeading(p.index),
    elevated: !!moving && moving.elevated,
    style: {
      transform: `translate3d(${x}px, ${y}px, 0) scale(${moving ? moving.scale : 1})`,
      zIndex: moving ? 2 : 1,
    },
  }
}))

const badges = computed(() => layout.value.flatMap(p => {
  const count = frame.value && frame.value.arriving < 0.5 ? p.parkedCount : p.finalCount
  if (!p.showCount || count < 2) return []
  return [{
    index: p.index, count,
    style: {
      left: (p.center.x + 0.5) * props.cellSize - 14 + 'px',
      top: (p.center.y + 0.5) * props.cellSize - 14 + 'px',
    },
  }]
}))
</script>

<template>
  <div class="trade-planes" aria-hidden="true">
    <svg v-if="frame" viewBox="0 0 9 9" width="100%" height="100%" fill="none">
      <g v-if="frame.trail" :opacity="Math.min(1, (1 - frame.t) * 4)" stroke-linecap="round">
        <path :d="frame.trail" stroke="#fff9e9" stroke-width=".13" />
        <path :d="frame.trail" :stroke="ink" stroke-width=".07" stroke-dasharray=".16 .14" />
      </g>
      <circle v-if="frame.pulse" :cx="frame.x" :cy="frame.y" :r=".23 + .38 * frame.pulse"
              :stroke="ink" stroke-width=".07" :opacity="1 - frame.pulse" />
    </svg>
    <div v-for="token in tokens" :key="token.seat" class="token-slot" :style="token.style">
      <PlaneToken theme="trade" :seat="token.seat" badge="" compact :size="token.size"
                  :rotation="token.rotation" :elevated="token.elevated" />
    </div>
    <span v-for="badge in badges" :key="badge.index" class="multi-badge num" :style="badge.style">
      {{ badge.count }}
    </span>
  </div>
</template>

<style scoped>
.trade-planes {
  position: absolute;
  inset: 0;
  width: calc(9 * var(--cell-px));
  height: calc(9 * var(--cell-px));
  pointer-events: none;
  z-index: 5;
  line-height: 0;
}
.token-slot {
  position: absolute;
  top: 0;
  left: 0;
  display: flex;
}
.multi-badge {
  position: absolute;
  z-index: 3;
  min-width: 14px;
  height: 14px;
  padding: 0 3px;
  border-radius: 7px;
  background: #19334a;
  color: #fff;
  font-size: 10px;
  font-weight: 800;
  display: grid;
  place-items: center;
  line-height: 1;
  border: 1px solid #fff;
}
</style>
