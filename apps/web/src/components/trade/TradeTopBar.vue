<script setup lang="ts">
import { computed, ref } from 'vue'
import type { Seat } from '@ludo/rules'
import { TRADE_BOARD, formatWan, netWorth, getOwnedCells, getTradeCell } from '@ludo/rules'
import type { TradeState } from '@ludo/rules'
import { AppIcon, PlaneToken } from '../common'
import { TRADE_COMPANY_NAMES } from '../../composables/useTradeGame'

const props = defineProps<{
  state: TradeState
  humanSeat: Seat
}>()

const emit = defineEmits<{
  'open-help': []
  'open-settings': []
  'open-ledger': []
  'exit': []
}>()

const expandedSeat = ref<Seat | null>(null)

const ranking = computed(() => {
  return [...props.state.activeSeats].sort((a, b) => netWorth(props.state, b) - netWorth(props.state, a))
})

const leader = computed(() => {
  const top = ranking.value[0] ?? 'A'
  const worth = netWorth(props.state, top)
  return { seat: top, worth, pct: Math.min(100, Math.max(0, (worth / props.state.targetNetWorth) * 100)) }
})

function toggleSeat(s: Seat) {
  expandedSeat.value = expandedSeat.value === s ? null : s
}

function seatCells(s: Seat) {
  return getOwnedCells(props.state, s).map((idx) => {
    const cell = getTradeCell(idx)
    const own = props.state.ownership[String(idx)]
    return {
      code: TRADE_BOARD[idx]?.code ?? String(idx).padStart(2, '0'),
      label: cell.industry ? industryLabel(cell.industry) : cell.code,
      level: own?.level ?? 0,
    }
  })
}

function industryLabel(ind: string): string {
  const m: Record<string, string> = { maintenance: '机务', cargo: '货运', finance: '金融', tourism: '旅游' }
  return m[ind] ?? ind
}
</script>

<template>
  <header class="trade-topbar">
    <div class="topbar-row">
      <button type="button" class="btn-icon top-icon" aria-label="返回空港商会首页" @click="emit('exit')">
        <AppIcon name="arrow-left" :size="20" />
      </button>

      <div class="round-box">
        <strong>第 {{ props.state.round }} <span class="muted">/ {{ props.state.maxRounds }}</span> 轮</strong>
        <div class="leader-line">
          <span>{{ leader.seat }} 领先 {{ formatWan(leader.worth) }}</span>
          <small>目标 {{ formatWan(props.state.targetNetWorth) }}</small>
        </div>
        <div class="leader-bar" aria-hidden="true">
          <div class="leader-fill" :style="{ width: leader.pct + '%' }"></div>
        </div>
      </div>

      <div class="top-actions">
        <button type="button" class="btn-icon top-icon" aria-label="规则帮助" @click="emit('open-help')">
          <AppIcon name="circle-help" :size="20" />
        </button>
        <button type="button" class="btn-icon top-icon" aria-label="偏好设置" @click="emit('open-settings')">
          <AppIcon name="settings" :size="19" />
        </button>
      </div>
    </div>

    <div class="company-strip" role="list" aria-label="四公司资金速览">
      <button
        v-for="s in (['A','B','C','D'] as const)"
        :key="s"
        type="button"
        class="company-chip"
        :class="{ active: props.state.currentSeat === s, me: props.humanSeat === s, expanded: expandedSeat === s }"
        :style="{ '--seat-color': `var(--seat-t-${s.toLowerCase()})` }"
        role="listitem"
        @click="toggleSeat(s)"
      >
        <div class="chip-top">
          <span class="seat-dot">{{ s }}</span>
          <span v-if="s === props.humanSeat" class="me-tag">我</span>
          <PlaneToken
            theme="trade"
            :seat="s"
            :badge="''"
            :size="20"
            :compact="true"
          />
        </div>
        <div class="chip-cash num">{{ formatWan(props.state.players[s].cash) }}</div>
        <div class="chip-worth num">净 {{ formatWan(netWorth(props.state, s)) }}</div>
      </button>
    </div>

    <div v-if="expandedSeat" class="company-detail postage-card">
      <div class="detail-head">
        <strong>{{ expandedSeat }} · {{ TRADE_COMPANY_NAMES[expandedSeat] }}</strong>
        <button type="button" class="link-btn" @click="emit('open-ledger')">完整账本 →</button>
      </div>
      <p class="detail-stats num">
        现金 {{ formatWan(props.state.players[expandedSeat].cash) }} ·
        地块 {{ getOwnedCells(props.state, expandedSeat).length }} 块 ·
        圈收入 {{ props.state.players[expandedSeat].lapIncomeCount }} 次 ·
        争单胜 {{ props.state.players[expandedSeat].duelWins }} 场
      </p>
      <div v-if="seatCells(expandedSeat).length" class="deed-tags">
        <span v-for="c in seatCells(expandedSeat)" :key="c.code" class="deed-tag">
          {{ c.code }} {{ c.label }} L{{ c.level }}
        </span>
      </div>
      <p v-else class="text-muted empty-deeds">尚未持有地产</p>
    </div>
  </header>
</template>

<style scoped>
.trade-topbar {
  position: relative;
  z-index: 15;
  flex: 0 0 auto;
  padding: calc(var(--safe-top) + 4px) 8px 4px;
  background: rgba(233, 238, 242, 0.96);
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.topbar-row {
  display: flex;
  align-items: center;
  gap: 6px;
}

.top-icon {
  width: 34px;
  height: 34px;
  min-width: 34px;
  min-height: 34px;
}

.top-actions {
  display: flex;
  gap: 4px;
}

.round-box {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
  background: var(--trade-ticket);
  border: 1px solid var(--trade-brass-line);
  border-radius: var(--radius-sm);
  padding: 4px 10px;
}

.round-box > strong {
  font-size: var(--text-md);
  color: var(--trade-brass-ink);
}

.muted {
  color: var(--ink-soft);
  font-weight: 500;
}

.leader-line {
  display: flex;
  justify-content: space-between;
  font-size: 11px;
  color: var(--ink-soft);
}

.leader-line small {
  font-size: 10px;
}

.leader-bar {
  height: 4px;
  border-radius: 2px;
  background: #eadfc6;
  overflow: hidden;
}

.leader-fill {
  height: 100%;
  background: var(--trade-brass);
  transition: width 240ms ease;
}

.company-strip {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 5px;
}

.company-chip {
  padding: 4px 6px;
  border-radius: var(--radius-sm);
  background: var(--trade-ticket);
  border: 1.5px solid rgba(25, 51, 74, 0.18);
  border-top: 3px solid var(--seat-color);
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 1px;
  text-align: left;
  line-height: 1.25;
}

.company-chip.me {
  background: #fffcf2;
}

.company-chip.active {
  box-shadow: 0 0 0 2px var(--seat-color);
}

.chip-top {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 3px;
}

.seat-dot {
  font-weight: 900;
  color: var(--seat-color);
  font-size: var(--text-xs);
}

.me-tag {
  font-size: 10px;
  background: var(--trade-brass-soft);
  color: var(--trade-brass-ink);
  padding: 0 4px;
  border-radius: 3px;
  font-weight: 700;
}

.chip-top :deep(svg) {
  margin-left: auto;
}

.chip-cash {
  font-size: 12px;
  font-weight: 800;
  color: var(--ink);
}

.chip-worth {
  font-size: 10.5px;
  color: var(--ink-soft);
}

.company-detail {
  position: absolute;
  top: 100%;
  left: 8px;
  right: 8px;
  z-index: 25;
  padding: 8px 10px;
  background: var(--trade-ticket);
  box-shadow: 0 8px 20px rgba(25, 51, 74, 0.2);
}

.detail-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-size: var(--text-xs);
}

.link-btn {
  color: var(--trade-brass-ink);
  font-weight: 700;
  font-size: var(--text-xs);
  min-height: 32px;
}

.detail-stats {
  font-size: 11px;
  color: var(--ink-soft);
  margin: 3px 0 6px;
}

.deed-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.deed-tag {
  font-size: 10.5px;
  padding: 2px 6px;
  background: var(--color-surface-2);
  border-radius: 4px;
  border: 1px solid var(--ink-line);
}

.empty-deeds {
  font-size: 11px;
}
</style>
