<script setup lang="ts">
import { computed, ref } from 'vue'
import type { Seat } from '@ludo/rules'
import {
  TRADE_BOARD,
  LAP_DISTANCE,
  LAP_INCOME,
  formatWan,
  computeRent,
  getTradeCell,
  netWorth,
  canTradeSnatch,
  AIRPORT_TOTAL_COST,
} from '@ludo/rules'
import type { TradeState } from '@ludo/rules'
import {
  AppIcon,
  DiceFace,
  PlaneToken,
  TradeSectorBadge,
  WealthEmblem,
} from '../common'

const props = withDefaults(defineProps<{
  state: TradeState
  humanSeat: Seat
  compact?: boolean
  selectedCell?: number | null
  speed?: 'normal' | 'fast'
}>(), {
  compact: false,
  selectedCell: null,
  speed: 'normal',
})

const emit = defineEmits<{
  'select-cell': [cellIndex: number]
  'open-ledger': []
}>()

const cellSize = computed(() => (props.compact ? 34 : 42))

/** 当前回合可选的目标格高亮集合与虚线目标 */
const highlightInfo = computed(() => {
  const s = props.state
  const highlights = new Set<number>()
  const dashed = new Set<number>()
  if (s.phase === 'finished') return { highlights, dashed }

  const activePos = s.players[s.currentSeat].position
  const landCell = s.lastLandingCell

  if (s.phase === 'landing_decision' && landCell !== null) {
    if (s.pendingDecisionKind === 'jump-chain') {
      const target = (landCell + 8) % 32
      highlights.add(target)
      dashed.add(target)
      if (canTradeSnatch(s, s.currentSeat, landCell).ok) {
        highlights.add(target)
      }
    } else if (s.pendingDecisionKind === 'buy-airport') {
      const t = getTradeCell(landCell).airportTarget
      if (t !== undefined) {
        highlights.add(t)
        dashed.add(t)
      }
    } else if (s.pendingDecisionKind === 'buy-property') {
      highlights.add(landCell)
    }
  }

  if (s.phase === 'upgrade' && s.currentSeat === props.humanSeat && !s.upgradeUsedThisTurn) {
    for (const key of Object.keys(s.ownership)) {
      const o = s.ownership[key]
      if (o && o.owner === props.humanSeat && o.level < 3) {
        highlights.add(Number(key))
      }
    }
  }

  return { highlights, dashed }
})

/** 支线机场跳向旅游站的虚线连线（在 9×9 坐标系内绘制 SVG 线段） */
const airportDashes = computed(() => {
  const lines: Array<{ x1: number; y1: number; x2: number; y2: number; key: string; active: boolean }> = []
  for (const cell of TRADE_BOARD) {
    if (cell.kind !== 'airport' || cell.airportTarget === undefined) continue
    const target = getTradeCell(cell.airportTarget)
    const cx1 = cell.x * cellSize.value + cellSize.value / 2
    const cy1 = cell.y * cellSize.value + cellSize.value / 2
    const cx2 = target.x * cellSize.value + cellSize.value / 2
    const cy2 = target.y * cellSize.value + cellSize.value / 2
    // 向棋盘内侧收拢 40% 作为短虚线示意，避免横穿地产文字
    const mx = cx1 + (cx2 - cx1) * 0.32
    const my = cy1 + (cy2 - cy1) * 0.32
    const active = props.state.phase === 'landing_decision' &&
      props.state.pendingDecisionKind === 'buy-airport' &&
      props.state.lastLandingCell === cell.index
    lines.push({ x1: cx1, y1: cy1, x2: mx, y2: my, key: `ap-${cell.index}`, active })
  }
  return lines
})

function cellStyle(x: number, y: number) {
  return {
    gridColumn: `${x + 1} / span 1`,
    gridRow: `${y + 1} / span 1`,
  }
}

function tokensOnCell(cellIndex: number): Seat[] {
  const seats: Seat[] = []
  for (const s of props.state.activeSeats) {
    if (props.state.players[s].position === cellIndex) seats.push(s)
  }
  return seats
}

function isHighlight(idx: number) {
  return highlightInfo.value.highlights.has(idx)
}

function isDashed(idx: number) {
  return highlightInfo.value.dashed.has(idx)
}

const currentPos = computed(() => props.state.players[props.state.currentSeat].position)
const humanDiceRemainder = computed(() => props.state.players[props.humanSeat].diceRemainder)
const lapStepsLeft = computed(() => {
  const rem = humanDiceRemainder.value % LAP_DISTANCE
  return LAP_DISTANCE - rem
})
const lapProgressPct = computed(() => Math.min(100, (humanDiceRemainder.value / LAP_DISTANCE) * 100))

const recentEvents = ref<string[]>([])
void recentEvents

/** 最近账本条目转为 1～2 条简报 */
const latestSummaries = computed<string[]>(() => {
  const items = props.state.ledger.slice(-2).reverse()
  if (items.length === 0) return ['四家公司已就绪，等待掷骰起航']
  return items.map((l) => {
    const sign = l.amount >= 0 ? '+' : '-'
    return `${l.seat} · ${entryLabel(l.type)}（${sign}${formatWan(Math.abs(l.amount))}）`
  })
})

function entryLabel(type: string): string {
  const map: Record<string, string> = {
    'lap-income': '满圈收入',
    'contract-income': '邮运合同',
    'buy-land': '购地置业',
    'airport-fee': '航线费',
    'airport-land': '机场飞购',
    'jump-cargo': '跳航运货',
    'jump-snatch': '跳航抢购',
    'rent-paid': '付租金',
    'rent-received': '收租金',
    'duel-order': '争单订单',
    upgrade: '扩建地产',
    'forced-sell': '八折强卖',
    'restructure-bank': '破产重组',
    init: '初始资金',
  }
  return map[type] ?? type
}

function cellTooltipLabel(idx: number): string {
  const cell = getTradeCell(idx)
  const own = props.state.ownership[String(idx)]
  if (cell.kind === 'property') {
    const ownerText = own ? `业主 ${own.owner} L${own.level}` : '空置待售'
    return `${cell.code} ${cell.industry ? '' : ''}${own ? computeRent(props.state, idx) / 10 + '万租' : formatWan(cell.price) + '价'} ${ownerText}`
  }
  if (cell.kind === 'airport') return `${cell.code} 支线机场`
  if (cell.kind === 'contract') return `${cell.code} 邮运合同`
  if (cell.kind === 'start') return `${cell.code} ${cell.startSeat} 公司起点`
  return `${cell.code} 停机坪`
}

const targetNetWorthText = computed(() => formatWan(props.state.targetNetWorth))
void netWorth
void AIRPORT_TOTAL_COST
void targetNetWorthText
</script>

<template>
  <div class="trade-board-wrap" :class="{ compact: props.compact }">
    <div class="trade-board-grid" :style="{ '--cell-px': cellSize + 'px' }" role="grid" aria-label="空港商会 32 格航图">
      <!-- 中央 7×7 财富中心与信息中枢 -->
      <div class="board-hub" :style="{ gridColumn: '2 / 9', gridRow: '2 / 9' }">
        <div class="hub-top">
          <button
            type="button"
            class="hub-emblem-btn"
            aria-label="打开财富排行榜与流水账本"
            @click="emit('open-ledger')"
          >
            <WealthEmblem :size="props.compact ? 54 : 72" />
          </button>
          <div class="hub-turn-meta">
            <span class="turn-chip" :style="{ '--chip-color': `var(--seat-t-${props.state.currentSeat.toLowerCase()})` }">
              {{ props.state.currentSeat }} {{ props.state.currentSeat === props.humanSeat ? '（你）' : '公司' }}
            </span>
            <small>{{ props.state.phase === 'finished' ? '已结算' : '行动中' }}</small>
          </div>
        </div>

        <button type="button" class="lap-card" @click="emit('open-ledger')">
          <div class="lap-head">
            <span>{{ props.humanSeat }} 公司骰程</span>
            <strong class="num">{{ humanDiceRemainder }} / {{ LAP_DISTANCE }}</strong>
          </div>
          <div class="lap-track" aria-hidden="true">
            <div class="lap-fill" :style="{ width: lapProgressPct + '%' }"></div>
          </div>
          <div class="lap-foot">
            <span>距 {{ formatWan(LAP_INCOME) }} 圈收入还差</span>
            <strong class="num">{{ lapStepsLeft }} 步</strong>
          </div>
        </button>

        <div class="dice-row">
          <div class="dice-pair">
            <DiceFace
              :value="(props.state.lastDice?.[0] as 1|2|3|4|5|6 | undefined) ?? null"
              accent="trade"
              :size="props.compact ? 34 : 44"
            />
            <DiceFace
              :value="(props.state.lastDice?.[1] as 1|2|3|4|5|6 | undefined) ?? null"
              accent="trade"
              :size="props.compact ? 34 : 44"
            />
          </div>
          <div class="dice-sum">
            <template v-if="props.state.lastDice">
              <span>点数和</span>
              <strong class="num">{{ props.state.lastDice[0] + props.state.lastDice[1] }}</strong>
            </template>
            <template v-else>
              <span>待起航</span>
            </template>
          </div>
        </div>

        <ul class="hub-feed" aria-label="最新行动动态">
          <li v-for="(line, i) in latestSummaries" :key="i">{{ line }}</li>
        </ul>
      </div>

      <!-- 32 格外环格 -->
      <button
        v-for="cell in TRADE_BOARD"
        :key="cell.index"
        type="button"
        role="gridcell"
        class="board-cell"
        :class="[
          `kind-${cell.kind}`,
          `ind-${cell.industry ?? 'none'}`,
          {
            'is-selected': props.selectedCell === cell.index,
            'is-current': currentPos === cell.index,
            'is-landing': props.state.lastLandingCell === cell.index && props.state.phase !== 'roll' && props.state.phase !== 'finished',
            'is-highlight': isHighlight(cell.index),
            'is-dashed': isDashed(cell.index),
          },
        ]"
        :style="cellStyle(cell.x, cell.y)"
        :aria-label="cellTooltipLabel(cell.index)"
        @click="emit('select-cell', cell.index)"
      >
        <!-- 地产格 -->
        <template v-if="cell.kind === 'property' && cell.industry">
          <TradeSectorBadge
            :sector="cell.industry"
            :level="props.state.ownership[String(cell.index)]?.level ?? 0"
            :owner="props.state.ownership[String(cell.index)]?.owner ?? null"
            :size="cellSize"
            :compact="props.compact"
            :occupied="tokensOnCell(cell.index).length > 0"
          />
        </template>

        <!-- 起点 -->
        <template v-else-if="cell.kind === 'start'">
          <div class="special-mark start-mark">
            <span class="start-code">{{ cell.code }}</span>
            <strong class="start-seat" :style="{ color: `var(--seat-t-${(cell.startSeat ?? 'A').toLowerCase()})` }">
              {{ cell.startSeat }}
            </strong>
            <small v-if="!props.compact">起点</small>
          </div>
        </template>

        <!-- 支线机场 -->
        <template v-else-if="cell.kind === 'airport'">
          <div class="special-mark airport-mark">
            <AppIcon name="plane" :size="props.compact ? 16 : 19" />
            <span class="cell-code">{{ cell.code }}</span>
            <small v-if="!props.compact">→{{ cell.airportTarget !== undefined ? String(cell.airportTarget).padStart(2, '0') : '' }}</small>
          </div>
        </template>

        <!-- 邮运合同 -->
        <template v-else-if="cell.kind === 'contract'">
          <div class="special-mark contract-mark">
            <AppIcon name="mail" :size="props.compact ? 16 : 19" />
            <strong>+1万</strong>
          </div>
        </template>

        <!-- 停机坪 -->
        <template v-else>
          <div class="special-mark apron-mark">
            <AppIcon name="anchor" :size="props.compact ? 15 : 18" />
            <small v-if="!props.compact">休整</small>
          </div>
        </template>

        <!-- 飞机叠放（单机居中，多机扇形偏移 + 数量角标） -->
        <div v-if="tokensOnCell(cell.index).length > 0" class="cell-tokens" aria-hidden="true">
          <div
            v-for="(s, i) in tokensOnCell(cell.index)"
            :key="s"
            class="token-slot"
            :class="{ single: tokensOnCell(cell.index).length === 1 }"
            :style="{ '--i': i }"
          >
            <PlaneToken
              theme="trade"
              :seat="s"
              :badge="''"
              :size="tokensOnCell(cell.index).length > 1 ? (props.compact ? 21 : 25) : (props.compact ? 25 : 29)"
              :compact="true"
            />
          </div>
          <span v-if="tokensOnCell(cell.index).length > 1" class="multi-badge num">
            {{ tokensOnCell(cell.index).length }}
          </span>
        </div>
      </button>

      <!-- 机场虚线航线提示层（pointer-events none） -->
      <svg
        class="airport-dash-layer"
        :viewBox="`0 0 ${cellSize * 9} ${cellSize * 9}`"
        aria-hidden="true"
      >
        <line
          v-for="line in airportDashes"
          :key="line.key"
          :x1="line.x1"
          :y1="line.y1"
          :x2="line.x2"
          :y2="line.y2"
          stroke="#7a5a14"
          stroke-width="1.6"
          stroke-dasharray="4 3"
          :opacity="line.active ? 0.95 : 0.32"
        />
      </svg>
    </div>
  </div>
</template>

<style scoped>
.trade-board-wrap {
  width: 100%;
  padding: 0 6px;
  display: flex;
  justify-content: center;
}

.trade-board-grid {
  position: relative;
  width: calc(var(--cell-px, 42px) * 9 + 4px);
  height: calc(var(--cell-px, 42px) * 9 + 4px);
  display: grid;
  grid-template-columns: repeat(9, var(--cell-px, 42px));
  grid-template-rows: repeat(9, var(--cell-px, 42px));
  background: #233a50;
  border: 2px solid #19334a;
  border-radius: var(--radius-md);
  overflow: hidden;
  box-shadow: var(--shadow-card);
}

.board-cell {
  position: relative;
  min-width: 0;
  min-height: 0;
  width: 100%;
  height: 100%;
  padding: 0;
  border: 0.5px solid rgba(25, 51, 74, 0.24);
  background: var(--trade-ticket);
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: visible;
  transition: box-shadow var(--duration-fast) ease, transform var(--duration-fast) ease;
}

.board-cell.kind-property.ind-maintenance { background: linear-gradient(180deg, var(--trade-mech-soft), #fdfbf5 55%); }
.board-cell.kind-property.ind-cargo { background: linear-gradient(180deg, var(--trade-cargo-soft), #fdfbf5 55%); }
.board-cell.kind-property.ind-finance { background: linear-gradient(180deg, var(--trade-finance-soft), #fdfbf5 55%); }
.board-cell.kind-property.ind-tourism { background: linear-gradient(180deg, var(--trade-tour-soft), #fdfbf5 55%); }

.board-cell.kind-airport { background: #e5edf5; color: #1d5b9b; }
.board-cell.kind-contract { background: #fff5d9; color: #7a5a14; }
.board-cell.kind-apron { background: #eef1f3; color: #41596e; }

.board-cell.is-current {
  box-shadow: inset 0 0 0 2px var(--trade-brass);
}
.board-cell.is-landing {
  box-shadow: inset 0 0 0 2.5px var(--stamp-red);
  z-index: 3;
}
.board-cell.is-highlight {
  box-shadow: inset 0 0 0 2px #2e856e;
  z-index: 3;
}
.board-cell.is-dashed {
  box-shadow: inset 0 0 0 2px #2e856e, inset 0 0 0 4px var(--trade-ticket);
  outline: 2px dashed #2e856e;
  outline-offset: -3px;
  z-index: 3;
}
.board-cell.is-selected {
  box-shadow: var(--action-double-stroke);
  z-index: 4;
}

.special-mark {
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 1px;
  pointer-events: none;
  line-height: 1;
}

.special-mark small {
  font-size: 9px;
  font-weight: 700;
}

.start-mark .start-code {
  font-size: 9px;
  color: var(--ink-soft);
  font-weight: 700;
}

.start-mark .start-seat {
  font-size: 17px;
  font-weight: 900;
}

.compact .start-mark .start-seat {
  font-size: 14px;
}

.cell-code {
  font-size: 9px;
  font-weight: 700;
}

.contract-mark strong {
  font-size: 10px;
  font-weight: 900;
}

.compact .contract-mark strong {
  font-size: 9px;
}

.cell-tokens {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  pointer-events: none;
  z-index: 2;
}

.token-slot {
  position: absolute;
  transform: translate(
    calc((var(--i) - 0.5) * 9px),
    calc((var(--i) - 0.5) * -6px)
  );
}

.token-slot.single {
  transform: none;
}

.multi-badge {
  position: absolute;
  right: -2px;
  bottom: -2px;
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

.board-hub {
  background:
    radial-gradient(circle at 50% 20%, rgba(184, 134, 45, 0.16), transparent 60%),
    #f6f1e4;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: space-evenly;
  padding: 4px 6px;
  gap: 2px;
  overflow: hidden;
  text-align: center;
}

.hub-top {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
}

.hub-emblem-btn {
  min-width: 44px;
  min-height: 44px;
  padding: 0;
  display: grid;
  place-items: center;
  border-radius: var(--radius-sm);
}

.hub-turn-meta {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 3px;
}

.turn-chip {
  display: inline-block;
  padding: 3px 8px;
  border-radius: var(--radius-pill);
  background: var(--chip-color, #233a50);
  color: #fff;
  font-size: var(--text-xs);
  font-weight: 800;
  white-space: nowrap;
}

.hub-turn-meta small {
  font-size: 11px;
  color: var(--ink-soft);
}

.lap-card {
  width: 94%;
  padding: 5px 8px;
  border-radius: var(--radius-sm);
  background: var(--trade-ticket);
  border: 1px solid var(--trade-brass-line);
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.lap-head,
.lap-foot {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-size: 11px;
  color: var(--ink-soft);
  min-height: 0;
}

.lap-head strong,
.lap-foot strong {
  color: var(--trade-brass-ink);
  font-size: 11.5px;
}

.lap-track {
  height: 6px;
  background: #eadfc6;
  border-radius: 3px;
  overflow: hidden;
}

.lap-fill {
  height: 100%;
  background: linear-gradient(90deg, var(--trade-brass), #d8a541);
  transition: width 220ms ease;
}

.dice-row {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
}

.dice-pair {
  display: flex;
  gap: 6px;
}

.dice-sum {
  display: flex;
  flex-direction: column;
  font-size: 11px;
  color: var(--ink-soft);
  line-height: 1.15;
}

.dice-sum strong {
  font-size: 20px;
  color: var(--ink);
}

.hub-feed {
  width: 94%;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.hub-feed li {
  font-size: 10.5px;
  color: var(--ink-soft);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  padding: 1px 4px;
  background: rgba(255, 255, 255, 0.65);
  border-radius: 4px;
}

.compact .hub-feed li {
  font-size: 9px;
}

.compact .lap-card {
  padding: 3px 5px;
}

.compact .lap-head,
.compact .lap-foot {
  font-size: 9.5px;
}

.compact .turn-chip {
  font-size: 10px;
  padding: 2px 6px;
}

.compact .hub-turn-meta small {
  font-size: 9px;
}

.airport-dash-layer {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
  z-index: 1;
}

@media (max-width: 359px) {
  .trade-board-wrap {
    padding: 0 4px;
  }
}
</style>
