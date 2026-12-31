<script setup lang="ts">
import { computed } from 'vue'
import {
  OUTER_RING_COORDS,
  HOME_LANE_COORDS,
  CENTER_POST_OFFICE,
  SEAT_META,
  absoluteGrid,
  outerGridColorIndex,
  STOP_AT_ENTRY_TEXT,
  type IslandsState,
  type LegalMove,
  type PlaneId,
  type Seat,
} from '@ludo/rules'
import IslandsFlightLayer from './IslandsFlightLayer.vue'
import { boardPositions, type IslandsFlight } from '../../composables/useIslandsAnimator'
import { PlaneToken } from '../common'
import type { IslandsPlayerView } from '../../composables/useIslandsLocal'
import {
  APRON_CENTERS,
  APRON_HEIGHT,
  APRON_WIDTH,
  apronSlotCenter,
  cellCenter,
  cellRect,
  crossSeaBezier,
} from '../../utils/islandsBoardGeometry'

const props = withDefaults(
  defineProps<{
    state: IslandsState
    flight?: IslandsFlight | null
    players: Record<Seat, IslandsPlayerView>
    selectedMove?: LegalMove | null
    legalMoves?: LegalMove[]
    interactive?: boolean
  }>(),
  {
    selectedMove: null,
    legalMoves: () => [],
    interactive: true,
  },
)

const emit = defineEmits<{
  'select-plane': [planeId: PlaneId]
}>()

const SEATS: readonly Seat[] = ['A', 'B', 'C', 'D']

const COLOR_BG = ['#F7D5D1', '#D2E6F9', '#FCEBB8', '#CFEDE6'] as const
const COLOR_HEX = ['#D94B42', '#2872BF', '#F2BB38', '#168674'] as const

interface GridCell {
  g: number
  x: number
  y: number
  rx: number
  ry: number
  rw: number
  rh: number
  cx: number
  cy: number
  colorIndex: 0 | 1 | 2 | 3
  bg: string
  colorHex: string
  isSafe: boolean
  noJumpSeats: Seat[]
}

const center = (x: number, y: number) => cellCenter({ x, y })

const outerCells = computed<GridCell[]>(() =>
  OUTER_RING_COORDS.map((c, g) => {
    const colorIndex = outerGridColorIndex(g)
    const noJumpSeats = props.state.activeSeats.filter((s) => absoluteGrid(s, 48) === g)
    const r = cellRect(c)
    return {
      g,
      x: c.x,
      y: c.y,
      rx: r.x + 4,
      ry: r.y + 4,
      rw: r.w - 8,
      rh: r.h - 8,
      cx: r.cx,
      cy: r.cy,
      colorIndex,
      bg: COLOR_BG[colorIndex],
      colorHex: COLOR_HEX[colorIndex],
      isSafe: props.state.safeGrids.includes(g),
      noJumpSeats,
    }
  }),
)

const diagonalArrows = [
  { from: 4, to: 5 },
  { from: 17, to: 18 },
  { from: 30, to: 31 },
  { from: 43, to: 44 },
].map(({ from, to }) => {
  const a = OUTER_RING_COORDS[from]!
  const b = OUTER_RING_COORDS[to]!
  const ca = center(a.x, a.y)
  const cb = center(b.x, b.y)
  return { from, to, x1: ca.cx, y1: ca.cy, x2: cb.cx, y2: cb.cy }
})

interface CrossSeaArc {
  seat: Seat
  d: string
  labelX: number
  labelY: number
  highlighted: boolean
}

const crossSeaArcs = computed<CrossSeaArc[]>(() => {
  const selected = props.selectedMove
  return props.state.activeSeats.map((seat) => {
    const bz = crossSeaBezier(seat)
    const highlighted = Boolean(
      selected &&
        selected.seat === seat &&
        (selected.preview.flyoverType === 'cross-sea' || selected.preview.jumped),
    )
    return {
      seat,
      d: bz.d,
      labelX: bz.labelX,
      labelY: bz.labelY,
      highlighted,
    }
  })
})

const homeLanes = computed(() =>
  SEATS.map((seat) => {
    const enabled = props.state.activeSeats.includes(seat)
    return {
      seat,
      enabled,
      color: SEAT_META[seat].colorHex,
      cells: HOME_LANE_COORDS[seat].map((c) => {
        const r = cellRect(c)
        return {
          rx: r.x + 5,
          ry: r.y + 5,
          rw: r.w - 10,
          rh: r.h - 10,
          cx: r.cx,
          cy: r.cy,
        }
      }),
    }
  }),
)

interface ApronPlaneSlot {
  planeId: PlaneId
  seat: Seat
  number: number
  x: number
  y: number
  selectable: boolean
}

interface ApronView {
  seat: Seat
  enabled: boolean
  active: boolean
  x: number
  y: number
  islandPath: string
  color: string
  delivered: number
  target: number
  nickname: string
  planes: ApronPlaneSlot[]
  isTakeoffHint: boolean
}

const target = computed(() => (props.state.mode === 'express' ? 2 : 4))

function selectableIds(): Set<PlaneId> {
  const set = new Set<PlaneId>()
  if (!props.interactive || props.state.phase !== 'awaiting-move') return set
  for (const m of props.legalMoves) {
    set.add(m.planeId)
    for (const id of m.equivalentPlaneIds) set.add(id)
  }
  return set
}

const aprons = computed<ApronView[]>(() => {
  const sel = selectableIds()
  const hw = APRON_WIDTH / 2
  const hh = APRON_HEIGHT / 2
  return SEATS.map((seat) => {
    const { cx, cy } = APRON_CENTERS[seat]
    const enabled = props.state.activeSeats.includes(seat)
    const team = props.state.teams[seat]
    const parked = props.state.planes.filter((p) => p.seat === seat && p.progress === -1 && !props.flight?.plan.hidden.has(p.id))
    return {
      seat,
      enabled,
      active: enabled && props.state.currentSeat === seat && props.state.phase !== 'finished',
      x: cx,
      y: cy,
      islandPath: `M ${cx - hw + 44} ${cy - hh} H ${cx + hw - 44} Q ${cx + hw} ${cy - hh} ${cx + hw} ${cy - hh + 44} V ${cy + hh - 44} Q ${cx + hw} ${cy + hh} ${cx + hw - 44} ${cy + hh} H ${cx - hw + 44} Q ${cx - hw} ${cy + hh} ${cx - hw} ${cy + hh - 44} V ${cy - hh + 44} Q ${cx - hw} ${cy - hh} ${cx - hw + 44} ${cy - hh} Z`,
      color: SEAT_META[seat].colorHex,
      delivered: team.deliveredCount,
      target: target.value,
      nickname: props.players[seat]?.nickname ?? SEAT_META[seat].islandName,
      planes: parked.map((p) => {
        const slot = apronSlotCenter(seat, p.number - 1, props.state.mode)
        return {
          planeId: p.id,
          seat,
          number: p.number,
          x: slot.x,
          y: slot.y,
          selectable: sel.has(p.id),
        }
      }),
      isTakeoffHint: enabled && parked.some((p) => sel.has(p.id)),
    }
  })
})

const boardPlanes = computed(() => {
  const sel = selectableIds()
  return boardPositions(props.state.planes)
    .filter(p => !props.flight?.plan.hidden.has(p.planeId))
    .map(p => ({
      ...p,
      selectable: sel.has(p.planeId),
      selected: props.selectedMove?.planeId === p.planeId,
    }))
})

const previewPath = computed(() => {
  const move = props.selectedMove
  if (!move || !move.preview.coordinates.length) return null
  const segments = move.preview.coordinates.map((seg) =>
    seg.map((c) => {
      const p = center(c.x, c.y)
      return `${p.cx},${p.cy}`
    }),
  )
  const lastSeg = move.preview.coordinates[move.preview.coordinates.length - 1]!
  const end = lastSeg[lastSeg.length - 1]!
  const endPos = center(end.x, end.y)
  const firstSeg = move.preview.coordinates[0]!
  const start = firstSeg[0]!
  const startPos = center(start.x, start.y)
  // Cross-sea arc highlight for preview curves that bow via control point
  const curves = move.preview.coordinates.map((seg, i) => {
    if (i > 0 && move.preview.flyoverType === 'cross-sea') return crossSeaBezier(move.seat).d
    const pts = seg.map((c) => center(c.x, c.y))
    if (pts.length === 2) {
      const [a, b] = pts as [{ cx: number; cy: number }, { cx: number; cy: number }]
      const dist = Math.hypot(b.cx - a.cx, b.cy - a.cy)
      if (dist > 650) {
        const mx = (a.cx + b.cx) / 2
        const my = (a.cy + b.cy) / 2
        const qx = mx + (750 - mx) * 0.65
        const qy = my + (750 - my) * 0.65
        return `M ${a.cx} ${a.cy} Q ${qx} ${qy} ${b.cx} ${b.cy}`
      }
      return `M ${a.cx} ${a.cy} L ${b.cx} ${b.cy}`
    }
    return ''
  })
  return {
    segments,
    curves,
    startPos,
    endPos,
    capturedCount: move.preview.capturedPlaneIds.length,
    stopAtEntry: move.preview.flyoverType === 'stop-at-entry',
    color: SEAT_META[move.seat].colorHex,
    labelAnchorX: Math.min(1240, Math.max(260, endPos.cx)),
    labelAnchorY: endPos.cy > 1250 ? endPos.cy - 130 : endPos.cy + 120,
  }
})

const seaWaves = [
  'M 90 610 q 30 -16 60 0 t 60 0',
  'M 1230 610 q 30 -16 60 0 t 60 0',
  'M 610 90 q 30 -16 60 0 t 60 0',
  'M 610 1410 q 30 -16 60 0 t 60 0',
  'M 90 1390 q 30 -16 60 0 t 60 0',
  'M 1230 1390 q 30 -16 60 0 t 60 0',
  'M 1220 880 q 30 -16 60 0 t 60 0',
  'M 130 160 q 25 -12 50 0 t 50 0',
]

function onPlaneClick(planeId: PlaneId, selectable: boolean) {
  if (!props.interactive || !selectable) return
  emit('select-plane', planeId)
}

const centerPos = center(CENTER_POST_OFFICE.x, CENTER_POST_OFFICE.y)
</script>

<template>
  <div class="islands-board-wrap">
    <svg
      viewBox="0 0 1500 1500"
      class="islands-board"
      role="img"
      aria-label="云海邮局棋盘"
    >
      <defs>
        <filter id="island-shadow" x="-20%" y="-20%" width="140%" height="140%">
          <feDropShadow dx="0" dy="8" stdDeviation="10" flood-color="#19334a" flood-opacity="0.14" />
        </filter>
        <marker id="arrow-ink" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M 0 1 L 9 5 L 0 9 z" fill="#19334a" />
        </marker>
      </defs>

      <!-- Sea -->
      <rect x="0" y="0" width="1500" height="1500" rx="56" fill="#D9EDF2" stroke="#B5DCE5" stroke-width="6" />
      <g fill="none" stroke="#BFE2EA" stroke-width="9" stroke-linecap="round">
        <path v-for="(w, i) in seaWaves" :key="i" :d="w" />
      </g>

      <!-- Corner islands / aprons (compact) -->
      <g class="aprons">
        <g v-for="ap in aprons" :key="'ap-' + ap.seat">
          <path
            :d="ap.islandPath"
            :fill="ap.enabled ? '#FFF8E6' : '#EDF5F2'"
            :stroke="ap.enabled ? ap.color : '#A9C4C8'"
            :stroke-width="ap.enabled ? 10 : 5"
            :stroke-dasharray="ap.enabled ? undefined : '16 12'"
            filter="url(#island-shadow)"
          />
          <rect
            v-if="ap.active"
            :x="ap.x - APRON_WIDTH / 2 - 8"
            :y="ap.y - APRON_HEIGHT / 2 - 8"
            :width="APRON_WIDTH + 16"
            :height="APRON_HEIGHT + 16"
            rx="50"
            fill="none"
            :stroke="ap.color"
            stroke-width="12"
            class="turn-pulse"
          />
          <!-- compact tarmac pad -->
          <rect
            v-if="ap.enabled"
            :x="ap.x - 134"
            :y="ap.y - 68"
            width="268"
            height="186"
            rx="32"
            fill="#F7EED8"
            :stroke="ap.color"
            stroke-width="4"
            stroke-dasharray="12 8"
            opacity="0.92"
          />
          <!-- compact header pill inside apron -->
          <g :transform="'translate(' + ap.x + ' ' + (ap.y - 104) + ')'">
            <rect x="-136" y="-26" width="272" height="52" rx="26" fill="#19334A" :opacity="ap.enabled ? 0.92 : 0.45" />
            <template v-if="ap.enabled">
              <text x="-112" y="9" font-size="26" font-weight="800" fill="#FFF9E9">{{ SEAT_META[ap.seat].islandName }}</text>
              <text x="114" y="10" text-anchor="end" font-size="28" font-weight="900" :fill="ap.seat === 'C' ? '#FFD664' : '#FFF9E9'">
                {{ ap.delivered }}/{{ ap.target }}
              </text>
            </template>
            <text v-else x="0" y="9" text-anchor="middle" font-size="24" font-weight="700" fill="#FFF9E9">空岛</text>
          </g>

          <!-- apron planes -->
          <g v-for="pp in ap.planes" :key="pp.planeId">
            <circle
              v-if="pp.selectable"
              :cx="pp.x"
              :cy="pp.y"
              r="58"
              fill="rgba(255, 217, 102, 0.48)"
              stroke="#F2BB38"
              stroke-width="6"
              class="select-ring"
            />
            <g
              :transform="'translate(' + (pp.x - 44) + ' ' + (pp.y - 44) + ')'"
              :class="{ 'plane-clickable': pp.selectable }"
              @click.stop="onPlaneClick(pp.planeId, pp.selectable)"
            >
              <PlaneToken
                :seat="pp.seat"
                theme="islands"
                :size="88"
                :badge="pp.number"
                :selected="pp.selectable"
              />
            </g>
          </g>
        </g>
      </g>

      <!-- Home lanes -->
      <g class="home-lanes">
        <g v-for="lane in homeLanes" :key="'hl-' + lane.seat" :opacity="lane.enabled ? 1 : 0.32">
          <g v-for="(c, idx) in lane.cells" :key="idx">
            <rect
              :x="c.rx"
              :y="c.ry"
              :width="c.rw"
              :height="c.rh"
              rx="18"
              :fill="lane.color"
              :fill-opacity="0.18 + idx * 0.1"
              :stroke="lane.color"
              stroke-width="4"
            />
            <circle :cx="c.cx" :cy="c.cy" r="11" :fill="lane.color" opacity="0.75" />
          </g>
        </g>
      </g>

      <!-- Outer 52 cells -->
      <g class="outer-cells">
        <g v-for="cell in outerCells" :key="'g' + cell.g">
          <rect
            :x="cell.rx"
            :y="cell.ry"
            :width="cell.rw"
            :height="cell.rh"
            rx="18"
            :fill="cell.bg"
            stroke="#FFFFFF"
            stroke-width="4"
          />
          <!-- shape mark -->
          <g :transform="'translate(' + cell.cx + ' ' + cell.cy + ')'" opacity="0.85">
            <circle v-if="cell.colorIndex === 0" r="15" :fill="cell.colorHex" />
            <path v-else-if="cell.colorIndex === 1" d="M 0 -18 L 17 12 L -17 12 Z" :fill="cell.colorHex" />
            <path
              v-else-if="cell.colorIndex === 2"
              d="M 0 -19 L 18 0 L 0 19 L -18 0 Z"
              fill="#F2BB38"
              stroke="#19334A"
              stroke-width="3.5"
            />
            <rect v-else x="-14" y="-14" width="28" height="28" rx="5" :fill="cell.colorHex" />
          </g>
          <!-- safe harbor shield (only active safeGrids) -->
          <g v-if="cell.isSafe" :transform="'translate(' + (cell.cx + 25) + ' ' + (cell.cy - 25) + ')'">
            <path
              d="M 0 -22 L 21 -14 V 2 C 21 15 11 23 0 28 C -11 23 -21 15 -21 2 V -14 Z"
              fill="#FFF9E9"
              stroke="#19334A"
              stroke-width="4.5"
              stroke-linejoin="round"
            />
            <path d="M -9 0 L -2 8 L 10 -6" fill="none" stroke="#168674" stroke-width="5" stroke-linecap="round" stroke-linejoin="round" />
          </g>
          <!-- hollow p48 no-jump markers -->
          <circle
            v-for="s in cell.noJumpSeats"
            :key="'nj' + s"
            :cx="cell.cx - 26"
            :cy="cell.cy - 26"
            r="16"
            fill="none"
            :stroke="SEAT_META[s].colorHex"
            stroke-width="5"
            stroke-dasharray="7 5"
          />
        </g>

        <!-- diagonal step arrows -->
        <g class="diagonal-arrows" stroke="#19334A" stroke-width="6" stroke-linecap="round" opacity="0.75">
          <g v-for="a in diagonalArrows" :key="a.from">
            <line
              :x1="a.x1 + (a.x2 - a.x1) * 0.22"
              :y1="a.y1 + (a.y2 - a.y1) * 0.22"
              :x2="a.x1 + (a.x2 - a.x1) * 0.76"
              :y2="a.y1 + (a.y2 - a.y1) * 0.76"
              marker-end="url(#arrow-ink)"
            />
          </g>
        </g>

        <!-- Cross-sea dashed arcs (above tracks, below planes & preview) -->
        <g class="cross-sea" pointer-events="none">
          <g v-for="arc in crossSeaArcs" :key="'cs-' + arc.seat">
            <path
              :d="arc.d"
              fill="none"
              :stroke="arc.highlighted ? SEAT_META[arc.seat].colorHex : '#2872BF'"
              :stroke-width="arc.highlighted ? 16 : 9"
              stroke-dasharray="22 16"
              stroke-linecap="round"
              :opacity="arc.highlighted ? 0.92 : 0.3"
            />
            <g v-if="arc.highlighted" :transform="'translate(' + arc.labelX + ' ' + arc.labelY + ')'" opacity="0.96">
              <rect x="-58" y="-23" width="116" height="46" rx="23" fill="#FFF9E9" :stroke="SEAT_META[arc.seat].colorHex" stroke-width="4" />
              <text x="0" y="7" text-anchor="middle" font-size="24" font-weight="900" fill="#19334A">跨海</text>
            </g>
          </g>
        </g>
      </g>

      <!-- Center post office -->
      <g :transform="'translate(' + centerPos.cx + ' ' + centerPos.cy + ')'">
        <circle r="102" fill="#FFF9E9" stroke="#19334A" stroke-width="8" />
        <circle r="80" fill="#FBE3DF" stroke="#D94B42" stroke-width="4" stroke-dasharray="10 7" />
        <path d="M -34 -16 L 34 -16 L 34 24 L -34 24 Z M -34 -16 L 0 8 L 34 -16" fill="none" stroke="#D94B42" stroke-width="7" stroke-linejoin="round" />
        <text x="0" y="60" text-anchor="middle" font-size="25" font-weight="900" fill="#19334A">邮局</text>
      </g>

      <!-- Board planes (outer / home-lane) -->
      <g class="board-planes">
        <g v-for="bp in boardPlanes" :key="bp.planeId">
          <circle
            v-if="bp.selectable"
            :cx="bp.x"
            :cy="bp.y"
            r="54"
            fill="rgba(255, 217, 102, 0.45)"
            stroke="#F2BB38"
            stroke-width="6"
            class="select-ring"
          />
          <g
            :transform="'translate(' + (bp.x - bp.size / 2) + ' ' + (bp.y - bp.size / 2) + ')'"
            :class="{ 'plane-clickable': bp.selectable }"
            @click.stop="onPlaneClick(bp.planeId, bp.selectable)"
          >
            <PlaneToken
              :seat="bp.seat"
              theme="islands"
              :size="bp.size"
              :badge="bp.badge"
              :selected="bp.selected || bp.selectable"
            />
          </g>
        </g>
      </g>

      <!-- Selected move preview -->
      <g v-if="previewPath" class="preview-overlay" pointer-events="none">
        <path
          v-for="(d, i) in previewPath.curves"
          :key="'seg' + i"
          :d="d"
          fill="none"
          stroke="#FFF9E9"
          stroke-width="26"
          stroke-linecap="round"
          stroke-linejoin="round"
          opacity="0.85"
        />
        <path
          v-for="(d, i) in previewPath.curves"
          :key="'ink' + i"
          :d="d"
          fill="none"
          stroke="#19334A"
          stroke-width="11"
          stroke-dasharray="24 16"
          stroke-linecap="round"
          stroke-linejoin="round"
        />
        <!-- ghost endpoint shadow -->
        <circle
          :cx="previewPath.endPos.cx"
          :cy="previewPath.endPos.cy"
          r="40"
          :fill="previewPath.color"
          fill-opacity="0.38"
          stroke="#19334A"
          stroke-width="6"
          stroke-dasharray="10 7"
        />

        <!-- danger flag for captures -->
        <g v-if="previewPath.capturedCount > 0" :transform="'translate(' + (previewPath.endPos.cx + 24) + ' ' + (previewPath.endPos.cy - 74) + ')'">
          <line x1="0" y1="0" x2="0" y2="-64" stroke="#19334A" stroke-width="7" stroke-linecap="round" />
          <path d="M 0 -64 L 56 -48 L 0 -30 Z" fill="#D94B42" stroke="#19334A" stroke-width="4" stroke-linejoin="round" />
          <rect x="-64" y="-102" width="130" height="38" rx="19" fill="#D94B42" stroke="#FFF9E9" stroke-width="4" />
          <text x="1" y="-76" text-anchor="middle" font-size="23" font-weight="900" fill="#FFF9E9">撞回 {{ previewPath.capturedCount }} 架</text>
        </g>

        <!-- stop-at-entry label -->
        <g
          v-if="previewPath.stopAtEntry"
          :transform="'translate(' + previewPath.labelAnchorX + ' ' + (previewPath.labelAnchorY - 110) + ')'"
        >
          <rect x="-195" y="-32" width="390" height="64" rx="32" fill="#FFF2CF" stroke="#19334A" stroke-width="5" />
          <text x="0" y="10" text-anchor="middle" font-size="30" font-weight="900" fill="#19334A">{{ STOP_AT_ENTRY_TEXT }}</text>
        </g>
      </g>
      <IslandsFlightLayer v-if="flight" :flight="flight" />
    </svg>
  </div>
</template>

<style scoped>
.islands-board-wrap {
  width: 100%;
  height: 100%;
  container-type: size;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  line-height: 0;
}
.islands-board {
  width: min(100cqw, 100cqh);
  height: min(100cqw, 100cqh);
  max-width: 100%;
  max-height: 100%;
  display: block;
  touch-action: manipulation;
  user-select: none;
}
.turn-pulse {
  animation: pulse-border 1.3s ease-in-out infinite;
}
.select-ring {
  animation: ring-glow 1.4s ease-in-out infinite;
}
.plane-clickable {
  cursor: pointer;
}
@keyframes pulse-border {
  0%, 100% { opacity: 0.95; stroke-width: 14; }
  50% { opacity: 0.3; stroke-width: 7; }
}
@keyframes ring-glow {
  0%, 100% { opacity: 0.85; }
  50% { opacity: 0.3; }
}
</style>
