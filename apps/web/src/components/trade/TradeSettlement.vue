<script setup lang="ts">
import { computed } from 'vue'
import type { Seat } from '@ludo/rules'
import { formatWan, netWorth, getOwnedCells } from '@ludo/rules'
import type { TradeState } from '@ludo/rules'
import { AppIcon, WealthEmblem } from '../common'
import { TRADE_COMPANY_NAMES } from '../../composables/useTradeGame'

const props = defineProps<{
  state: TradeState
  humanSeat: Seat
}>()

const emit = defineEmits<{
  restart: []
  home: []
}>()

interface RowItem {
  seat: Seat
  name: string
  cash: number
  cost: number
  worth: number
  lapIncomes: number
  duelWins: number
  ownedCount: number
  isWinner: boolean
  badges: Array<{ label: string; kind: 'crown' | 'lap' | 'duel' }>
}

const rows = computed<RowItem[]>(() => {
  const base = (props.state.rankings.length ? props.state.rankings : [...props.state.activeSeats].sort((a, b) => netWorth(props.state, b) - netWorth(props.state, a)))
  const enriched = base.map((seat) => {
    const p = props.state.players[seat]
    const owned = getOwnedCells(props.state, seat)
    let cost = 0
    for (const idx of owned) cost += props.state.ownership[String(idx)]?.paidCost ?? 0
    return {
      seat,
      name: TRADE_COMPANY_NAMES[seat],
      cash: p.cash,
      cost,
      worth: netWorth(props.state, seat),
      lapIncomes: p.lapIncomeCount,
      duelWins: p.duelWins,
      ownedCount: owned.length,
      isWinner: seat === props.state.winner,
      badges: [] as Array<{ label: string; kind: 'crown' | 'lap' | 'duel' }>,
    }
  })

  const topWorth = Math.max(...enriched.map((r) => r.worth))
  const maxLap = Math.max(...enriched.map((r) => r.lapIncomes))
  const maxDuel = Math.max(...enriched.map((r) => r.duelWins))

  for (const r of enriched) {
    if (r.worth === topWorth) r.badges.push({ label: '净资产冠军', kind: 'crown' })
    if (maxLap > 0 && r.lapIncomes === maxLap) r.badges.push({ label: '满圈航行王', kind: 'lap' })
    if (maxDuel > 0 && r.duelWins === maxDuel) r.badges.push({ label: '争单能手', kind: 'duel' })
  }
  return enriched
})

const winnerRow = computed(() => rows.value.find((r) => r.isWinner) ?? rows.value[0] ?? null)
</script>

<template>
  <div class="settlement-overlay" role="dialog" aria-modal="true" aria-label="商会终局结算账本">
    <div class="settlement-card postage-card">
      <div class="settle-head">
        <WealthEmblem :size="72" />
        <div class="settle-title">
          <span class="settle-kicker">空港商会 · 终局账本</span>
          <h2>{{ winnerRow ? `${winnerRow.seat} 公司夺魁！` : '经营结算' }}</h2>
          <p v-if="winnerRow" class="text-muted">
            净资产 {{ formatWan(winnerRow.worth) }}
            <template v-if="winnerRow.seat === humanSeat"> · 恭喜你的航空公司登顶商会！</template>
          </p>
        </div>
      </div>

      <ul class="settle-list">
        <li
          v-for="(r, idx) in rows"
          :key="r.seat"
          class="settle-row"
          :class="{ me: r.seat === humanSeat, first: idx === 0 }"
        >
          <div class="row-head">
            <span class="medal num">#{{ idx + 1 }}</span>
            <strong>{{ r.seat }} · {{ r.name }}</strong>
            <span v-if="r.isWinner" class="win-crown"><AppIcon name="crown" :size="15" /> 总冠军</span>
            <strong v-else class="row-worth num">{{ formatWan(r.worth) }}</strong>
          </div>
          <div class="row-stats num">
            现金 {{ formatWan(r.cash) }} · 地产成本 {{ formatWan(r.cost) }} · 净资产 <b>{{ formatWan(r.worth) }}</b>
          </div>
          <div class="row-stats num sub">
            满圈收入 {{ r.lapIncomes }} 次 · 争单胜场 {{ r.duelWins }} · 持地 {{ r.ownedCount }} 块
          </div>
          <div v-if="r.badges.length" class="badge-row">
            <span v-for="b in r.badges" :key="b.label" class="honor-badge" :class="`b-${b.kind}`">
              <AppIcon :name="b.kind === 'crown' ? 'crown' : b.kind === 'lap' ? 'plane' : 'trophy'" :size="12" />
              {{ b.label }}
            </span>
          </div>
        </li>
      </ul>

      <div class="settle-actions">
        <button type="button" class="btn btn-trade again-btn" @click="emit('restart')">
          <AppIcon name="refresh-cw" :size="18" /> 再来一局
        </button>
        <button type="button" class="btn btn-ghost home-btn" @click="emit('home')">
          返回商会首页
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.settlement-overlay {
  position: fixed;
  inset: 0;
  z-index: 80;
  background: rgba(25, 51, 74, 0.58);
  display: flex;
  align-items: flex-end;
  justify-content: center;
}

.settlement-card {
  width: 100%;
  max-width: var(--app-max-width, 460px);
  max-height: 92dvh;
  overflow-y: auto;
  background: var(--trade-ticket);
  border-radius: 22px 22px 0 0;
  padding-bottom: calc(18px + var(--safe-bottom));
}

.settle-head {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 4px 2px 12px;
  border-bottom: 2px dashed rgba(184, 134, 45, 0.4);
}

.settle-title {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.settle-kicker {
  font-size: var(--text-xs);
  color: var(--trade-brass-ink);
  font-weight: 800;
  letter-spacing: 0.08em;
}

.settle-title h2 {
  margin: 0;
  font-size: var(--text-2xl);
  color: var(--ink);
}

.settle-title p {
  margin: 0;
  font-size: var(--text-xs);
}

.settle-list {
  list-style: none;
  padding: 10px 0 0;
  margin: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.settle-row {
  padding: 8px 10px;
  background: #fff;
  border: 1.5px solid var(--ink-line);
  border-radius: var(--radius-md);
}

.settle-row.first {
  background: #fffcf0;
  border-color: var(--trade-brass);
}

.settle-row.me {
  box-shadow: inset 4px 0 0 var(--seat-t-a);
}

.row-head {
  display: flex;
  align-items: center;
  gap: 7px;
}

.medal {
  font-weight: 900;
  color: var(--trade-brass-ink);
}

.row-head strong {
  font-size: var(--text-sm);
}

.row-worth {
  margin-left: auto;
  color: var(--trade-brass-ink);
}

.win-crown {
  margin-left: auto;
  display: inline-flex;
  align-items: center;
  gap: 3px;
  font-size: var(--text-xs);
  font-weight: 800;
  color: var(--trade-brass-ink);
}

.row-stats {
  font-size: 11px;
  color: var(--ink-soft);
  margin-top: 3px;
}

.row-stats b {
  color: var(--ink);
}

.badge-row {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  margin-top: 6px;
}

.honor-badge {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  font-size: 10.5px;
  font-weight: 700;
  padding: 2px 7px;
  border-radius: var(--radius-pill);
}

.b-crown { background: #f6efda; color: #765a14; }
.b-lap { background: #dde9f3; color: #2d5575; }
.b-duel { background: #f8e6d8; color: #96501e; }

.settle-actions {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-top: 14px;
}

.again-btn,
.home-btn {
  width: 100%;
}
</style>
