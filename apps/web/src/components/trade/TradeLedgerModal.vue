<script setup lang="ts">
import { computed } from 'vue'
import type { Seat } from '@ludo/rules'
import {
  formatWan,
  netWorth,
  getOwnedCells,
  getTradeCell,
  countOwnedIndustry,
  computeRent,
  INDUSTRY_LABELS,
} from '@ludo/rules'
import type { TradeIndustry, LedgerEntryType, TradeState } from '@ludo/rules'
import { BaseModal, PlaneToken } from '../common'
import { TRADE_COMPANY_NAMES } from '../../composables/useTradeGame'

const props = defineProps<{
  open: boolean
  state: TradeState
  humanSeat: Seat
}>()

const emit = defineEmits<{
  'update:open': [value: boolean]
}>()

const INDUSTRIES: readonly TradeIndustry[] = ['maintenance', 'cargo', 'finance', 'tourism']

const ranking = computed(() => {
  return [...props.state.activeSeats]
    .map((seat) => {
      const p = props.state.players[seat]
      let deedCost = 0
      for (const idx of getOwnedCells(props.state, seat)) {
        deedCost += props.state.ownership[String(idx)]?.paidCost ?? 0
      }
      const rentIncome = props.state.ledger
        .filter((l) => l.seat === seat && l.type === 'rent-received')
        .reduce((sum, l) => sum + l.amount, 0)
      return {
        seat,
        name: TRADE_COMPANY_NAMES[seat],
        cash: p.cash,
        deedCost,
        worth: netWorth(props.state, seat),
        rentIncome,
        lapCount: p.lapIncomeCount,
        duelWins: p.duelWins,
        ownedCount: getOwnedCells(props.state, seat).length,
      }
    })
    .sort((a, b) => b.worth - a.worth)
})

const chains = computed(() => {
  return (['A', 'B', 'C', 'D'] as const).map((seat) => {
    const items = INDUSTRIES.map((ind) => {
      const count = countOwnedIndustry(props.state, seat, ind)
      return { industry: ind, label: INDUSTRY_LABELS[ind], count, active: count >= 2 }
    })
    return {
      seat,
      items,
      owned: getOwnedCells(props.state, seat).map((idx) => {
        const cell = getTradeCell(idx)
        return {
          idx,
          code: cell.code,
          level: props.state.ownership[String(idx)]?.level ?? 0,
          rentText: formatWan(computeRent(props.state, idx)),
          paidText: formatWan(props.state.ownership[String(idx)]?.paidCost ?? 0),
        }
      }),
    }
  }).filter((c) => c.owned.length > 0)
})

const recentLedger = computed(() => props.state.ledger.slice(-30).reverse())

const typeLabels: Record<LedgerEntryType, string> = {
  init: '初始注资',
  'lap-income': '满圈航行收入',
  'contract-income': '邮运合同收入',
  'buy-land': '购入地契',
  'airport-fee': '机场航线费',
  'airport-land': '机场飞购地价',
  'jump-cargo': '跳航运货分红',
  'jump-snatch': '跳航抢购地价',
  'rent-paid': '支付租金',
  'rent-received': '收取租金',
  'duel-order': '争单银行订单',
  upgrade: '远程扩建费用',
  'forced-sell': '赤字八折强卖',
  'restructure-bank': '银行破产重组注资',
}
</script>

<template>
  <BaseModal
    :open="open"
    title="财富排行榜与流水账本"
    @update:open="emit('update:open', $event)"
  >
    <div class="ledger-modal-body">
      <h3 class="sec-title">四公司净资产排行</h3>
      <ul class="rank-list">
        <li
          v-for="(r, i) in ranking"
          :key="r.seat"
          class="rank-card"
          :class="{ me: r.seat === humanSeat }"
        >
          <div class="rank-left">
            <span class="rank-no">{{ i + 1 }}</span>
            <PlaneToken theme="trade" :seat="r.seat" :badge="''" :size="28" :compact="true" />
          </div>
          <div class="rank-info">
            <strong>{{ r.seat }} · {{ r.name }} <em v-if="r.seat === humanSeat">（你）</em></strong>
            <small class="num">现金 {{ formatWan(r.cash) }} + 地产实付 {{ formatWan(r.deedCost) }} · 收租 {{ formatWan(r.rentIncome) }}</small>
            <small class="num text-muted">圈收入 {{ r.lapCount }} 次 · 争单胜 {{ r.duelWins }} 场 · 地块 {{ r.ownedCount }} 块</small>
          </div>
          <div class="rank-worth num">
            <strong>{{ formatWan(r.worth) }}</strong>
            <small>净资产</small>
          </div>
        </li>
      </ul>

      <h3 class="sec-title">产业连锁明细（同产业 ≥2 座激活跳航 + 0.4万租金加成）</h3>
      <div v-if="chains.length === 0" class="empty-box text-muted">尚无公司持有地产</div>
      <div v-for="c in chains" :key="c.seat" class="chain-block">
        <strong class="chain-seat">{{ c.seat }} 公司持有（{{ c.owned.length }} 块）：</strong>
        <div class="chain-chips">
          <span
            v-for="it in c.items"
            :key="it.industry"
            class="chain-chip"
            :class="{ active: it.active }"
          >
            {{ it.label }} {{ it.count }} 座{{ it.active ? ' · 连锁中' : '' }}
          </span>
        </div>
        <div class="owned-tags">
          <span v-for="o in c.owned" :key="o.idx" class="owned-tag num">
            {{ o.code }} L{{ o.level }}（租 {{ o.rentText }} / 本 {{ o.paidText }}）
          </span>
        </div>
      </div>

      <h3 class="sec-title">最近 30 条资金流水</h3>
      <div class="flow-table-wrap">
        <table class="flow-table">
          <thead>
            <tr>
              <th>轮</th>
              <th>公司</th>
              <th>事项</th>
              <th class="right">变动</th>
              <th class="right">余款</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="entry in recentLedger" :key="entry.seq">
              <td class="num">{{ entry.round }}</td>
              <td :style="{ color: `var(--seat-t-${entry.seat.toLowerCase()})`, fontWeight: 700 }">{{ entry.seat }}</td>
              <td>
                {{ typeLabels[entry.type] ?? entry.type }}
                <small v-if="entry.detail" class="flow-detail">{{ entry.detail }}</small>
              </td>
              <td class="right num" :class="entry.amount >= 0 ? 'pos' : 'neg'">
                {{ entry.amount >= 0 ? '+' : '-' }}{{ formatWan(Math.abs(entry.amount)) }}
              </td>
              <td class="right num">{{ formatWan(entry.cashAfter) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  </BaseModal>
</template>

<style scoped>
.ledger-modal-body {
  max-height: calc(85dvh - 120px);
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.sec-title {
  font-size: var(--text-sm);
  color: var(--trade-brass-ink);
  margin: 6px 0 0;
}

.rank-list {
  list-style: none;
  padding: 0;
  margin: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.rank-card {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px;
  background: #fff;
  border: 1.5px solid var(--ink-line);
  border-radius: var(--radius-md);
}

.rank-card.me {
  border-color: var(--trade-brass);
  background: #fffcf3;
}

.rank-left {
  display: flex;
  align-items: center;
  gap: 4px;
}

.rank-no {
  font-weight: 900;
  color: var(--trade-brass-ink);
  font-size: var(--text-md);
  width: 16px;
  text-align: center;
}

.rank-info {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.rank-info strong {
  font-size: var(--text-sm);
}

.rank-info strong em {
  font-style: normal;
  font-size: 11px;
  color: var(--trade-brass-ink);
}

.rank-info small {
  font-size: 10.5px;
  color: var(--ink-soft);
}

.rank-worth {
  text-align: right;
  display: flex;
  flex-direction: column;
}

.rank-worth strong {
  font-size: var(--text-md);
  color: var(--trade-brass-ink);
}

.rank-worth small {
  font-size: 10px;
  color: var(--ink-soft);
}

.chain-block {
  padding: 8px;
  background: #f6f2e8;
  border-radius: var(--radius-sm);
}

.chain-seat {
  font-size: var(--text-xs);
}

.chain-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  margin: 5px 0;
}

.chain-chip {
  font-size: 10.5px;
  padding: 2px 7px;
  border-radius: var(--radius-pill);
  background: #fff;
  color: var(--ink-soft);
  border: 1px solid var(--ink-line);
}

.chain-chip.active {
  background: #ddf1eb;
  color: #1f6754;
  border-color: #2e856e;
  font-weight: 700;
}

.owned-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.owned-tag {
  font-size: 10px;
  padding: 1px 5px;
  background: #fff;
  border-radius: 4px;
}

.empty-box {
  font-size: var(--text-xs);
  padding: 6px 0;
}

.flow-table-wrap {
  overflow-x: auto;
  border: 1px solid var(--ink-line);
  border-radius: var(--radius-sm);
}

.flow-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 11px;
}

.flow-table th {
  background: #efe7d6;
  color: var(--trade-brass-ink);
  padding: 6px 5px;
  text-align: left;
  font-weight: 700;
}

.flow-table td {
  padding: 5px;
  border-top: 1px solid var(--ink-line);
  vertical-align: top;
}

.flow-detail {
  display: block;
  font-size: 10px;
  color: var(--ink-soft);
}

.right {
  text-align: right !important;
  white-space: nowrap;
}

.pos {
  color: #1f6754;
  font-weight: 700;
}

.neg {
  color: var(--stamp-red);
}
</style>
