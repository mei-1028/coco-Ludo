<script setup lang="ts">
import { computed } from 'vue'
import type { Seat } from '@ludo/rules'
import {
  getTradeCell,
  getOwnedCells,
  getOpponentRecentDuels,
  computeRent,
  netWorth,
  formatWan,
  canTradeSnatch,
  countOwnedIndustry,
  INDUSTRY_LABELS,
  AIRPORT_FEE,
  JUMP_CARGO_INCOME,
  UPGRADE_COST,
} from '@ludo/rules'
import type { TradeLandingChoice, TradeRoute, TradeState } from '@ludo/rules'
import { AppIcon } from '../common'
import type {
  TradeDuelReveal,
  TradeDuelVariant,
  TradeAiSpeed,
} from '../../composables/useTradeGame'
import {
  labelTradeRoute,
  previewRentAfterUpgrade,
  TRADE_COMPANY_NAMES,
} from '../../composables/useTradeGame'

const props = defineProps<{
  state: TradeState
  humanSeat: Seat
  duelVariant: TradeDuelVariant
  aiSpeed: TradeAiSpeed
  flying?: boolean
  autoRoll: boolean
  autoRollCountdown: number
  turnCountdown: number | null
  lastDuelReveal: TradeDuelReveal | null
}>()

const emit = defineEmits<{
  roll: []
  landing: [choice: TradeLandingChoice]
  'forced-sell': [cellIndex: number]
  duel: [route: TradeRoute]
  upgrade: [cellIndex: number | null]
  'update-speed': [speed: TradeAiSpeed]
  'update-auto-roll': [enabled: boolean]
  'dismiss-duel-reveal': []
}>()

const humanPlayer = computed(() => props.state.players[props.humanSeat])
const humanWorth = computed(() => netWorth(props.state, props.humanSeat))
const humanDeedCost = computed(() => humanWorth.value - humanPlayer.value.cash)
const isMyTurn = computed(() => props.state.currentSeat === props.humanSeat)
const isAiActing = computed(() => !isMyTurn.value && !(props.state.phase === 'duel' && props.state.pendingDuelOpponent === props.humanSeat))

const landCell = computed(() => {
  const idx = props.state.lastLandingCell
  return idx !== null ? getTradeCell(idx) : null
})

/* ---------- 买地卡 ---------- */
const buyInfo = computed(() => {
  const cell = landCell.value
  if (!cell || props.state.pendingDecisionKind !== 'buy-property') return null
  const cashAfter = humanPlayer.value.cash - cell.price
  return {
    cell,
    price: cell.price,
    cashAfter,
    rent: Math.round(cell.price * 0.2),
    canAfford: humanPlayer.value.cash >= cell.price,
  }
})

/* ---------- 机场卡 ---------- */
const airportInfo = computed(() => {
  const cell = landCell.value
  if (!cell || props.state.pendingDecisionKind !== 'buy-airport' || cell.airportTarget === undefined) return null
  const target = getTradeCell(cell.airportTarget)
  return {
    cell,
    target,
    targetPrice: target.price,
    total: AIRPORT_FEE + target.price,
    canAfford: humanPlayer.value.cash >= AIRPORT_FEE + target.price,
  }
})

/* ---------- 同色跳航卡 ---------- */
const jumpInfo = computed(() => {
  const cell = landCell.value
  if (!cell || props.state.pendingDecisionKind !== 'jump-chain') return null
  const snatch = canTradeSnatch(props.state, props.humanSeat, cell.index)
  const targetCell = getTradeCell(snatch.target)
  const targetOwner = props.state.ownership[String(snatch.target)]?.owner ?? null
  const chainCount = cell.industry ? countOwnedIndustry(props.state, props.humanSeat, cell.industry) : 0
  let disabledReason = ''
  if (targetOwner) disabledReason = `目标已被 ${targetOwner} 公司购入`
  else if (targetCell.kind !== 'property') disabledReason = '跳航目标非地产格'
  else if (humanPlayer.value.cash < snatch.price) disabledReason = `现金不足（差 ${formatWan(snatch.price - humanPlayer.value.cash)}）`
  return {
    cell,
    chainCount,
    chainLabel: cell.industry ? INDUSTRY_LABELS[cell.industry] : '',
    target: targetCell,
    snatchPrice: snatch.price,
    snatchDisabled: disabledReason !== '',
    disabledReason,
  }
})

/* ---------- 强制处置 ---------- */
const deficitInfo = computed(() => {
  const cash = humanPlayer.value.cash
  const cells = getOwnedCells(props.state, props.humanSeat).map((idx) => {
    const cell = getTradeCell(idx)
    const own = props.state.ownership[String(idx)]
    const paid = own?.paidCost ?? 0
    const sell = Math.floor((paid * 8) / 10)
    return { idx, cell, paid, sell }
  })
  return { cash, deficit: cash < 0 ? -cash : 0, cells }
})

/* ---------- 争单暗选 ---------- */
const duelInfo = computed(() => {
  if (props.state.phase !== 'duel') return null
  const humanIsVisitor = props.state.currentSeat === props.humanSeat
  const humanIsDefender = props.state.pendingDuelOpponent === props.humanSeat
  if (!humanIsVisitor && !humanIsDefender) {
    return { spectator: true as const, opponent: null, roleLabel: '', hintText: null, recent: [] }
  }
  const aiOpponent: Seat | null = humanIsVisitor
    ? props.state.pendingDuelOpponent
    : props.state.currentSeat
  const aiPos = aiOpponent ? props.state.players[aiOpponent].position : 0
  let hintText: string | null = null
  if (props.duelVariant === 'hint' && aiOpponent) {
    // 与引擎 computeDuelHint 一致：AI 相对自家起点偏移奇偶决定偏好
    const startOffset: Record<Seat, number> = { A: 0, B: 8, C: 16, D: 24 }
    const offset = (aiPos - startOffset[aiOpponent] + 32) % 32
    const preferred: TradeRoute = offset % 2 === 1 ? 'passenger' : 'cargo'
    hintText = `对手本格偏向${labelTradeRoute(preferred)} 65%`
  }
  const cellIdx = props.state.pendingDuelCell ?? props.state.players[props.state.currentSeat].position
  const cell = getTradeCell(cellIdx)
  const recent = aiOpponent
    ? getOpponentRecentDuels(props.state, aiOpponent, 3).slice().reverse().map((r) => {
        const isVis = r.visitor === aiOpponent
        const myPick = isVis ? r.visitorChoice : r.defenderChoice
        const won = (isVis && r.winner === 'visitor') || (!isVis && r.winner === 'defender')
        return { round: r.round, choiceText: labelTradeRoute(myPick), won }
      })
    : []
  return {
    spectator: false as const,
    opponent: aiOpponent,
    roleLabel: humanIsVisitor ? '你是来客' : '你驻守本格',
    hintText,
    cellLabel: `${cell.code} 号格`,
    recent,
  }
})

/* ---------- 远程扩建 ---------- */
const upgradeInfo = computed(() => {
  if (props.state.phase !== 'upgrade' || !isMyTurn.value) return []
  if (props.state.upgradeUsedThisTurn) return []
  return getOwnedCells(props.state, props.humanSeat)
    .map((idx) => {
      const cell = getTradeCell(idx)
      const own = props.state.ownership[String(idx)]
      if (!own || own.level >= 3) return null
      const rents = previewRentAfterUpgrade(props.state, idx)
      return {
        idx,
        code: cell.code,
        label: cell.industry ? INDUSTRY_LABELS[cell.industry] : '',
        level: own.level,
        nextLevel: own.level + 1,
        currentRent: formatWan(rents.current),
        nextRent: formatWan(rents.next),
        disabled: humanPlayer.value.cash < UPGRADE_COST,
      }
    })
    .filter((x): x is NonNullable<typeof x> => x !== null)
    .sort((a, b) => a.idx - b.idx)
})

function turnTimeoutLabel(): string {
  const v = props.turnCountdown
  if (v === null) return ''
  if (props.state.phase === 'duel') return `暗选倒计时 ${v}s`
  return `思考倒计时 ${v}s`
}
</script>

<template>
  <section class="boarding-pass trade-deck" aria-label="飞行决策登机牌">
    <div class="deck-main">
    <!-- 固定资产票根区 -->
    <div class="deck-ledger-strip num">
      <div><small>现金</small><strong>{{ formatWan(humanPlayer.cash) }}</strong></div>
      <div><small>地产成本</small><strong>{{ formatWan(humanDeedCost) }}</strong></div>
      <div><small>净资产</small><strong>{{ formatWan(humanWorth) }}</strong></div>
      <div class="countdown-slot">
        <span v-if="turnTimeoutLabel()" class="timeout-pill">{{ turnTimeoutLabel() }}</span>
      </div>
    </div>

    <div class="ticket-perforation" aria-hidden="true"></div>

    <div class="boarding-pass-body deck-body">
      <!-- 揭示争单结果优先展示（不自动跳过） -->
      <div v-if="lastDuelReveal" class="duel-reveal-card">
        <div class="reveal-head">
          <AppIcon name="trophy" :size="20" />
          <strong>争单揭晓 · 赢家 {{ lastDuelReveal.winnerSeat }} 公司</strong>
        </div>
        <p class="reveal-grid">
          <span>来客 {{ lastDuelReveal.visitor }}：<b>{{ labelTradeRoute(lastDuelReveal.visitorChoice) }}</b></span>
          <span>驻守 {{ lastDuelReveal.defender }}：<b>{{ labelTradeRoute(lastDuelReveal.defenderChoice) }}</b></span>
        </p>
        <p class="reveal-prize num">
          {{ lastDuelReveal.winnerSeat === humanSeat ? '你赢得' : `${lastDuelReveal.winnerSeat} 公司赢得` }}
          {{ formatWan(lastDuelReveal.reward) }} 银行订单！
          <template v-if="!isMyTurn">（本席结束后继续 AI 快进）</template>
        </p>
        <button type="button" class="btn btn-trade reveal-btn" @click="emit('dismiss-duel-reveal')">
          继续经营
        </button>
      </div>

      <!-- AI 回合自动快进 -->
      <div v-else-if="flying || isAiActing" class="ai-turn-box">
        <div class="ai-turn-line">
          <span class="ai-badge" :style="{ background: `var(--seat-t-${state.currentSeat.toLowerCase()})` }">
            {{ state.currentSeat }}
          </span>
          <div class="ai-turn-text">
            <strong>{{ state.currentSeat }} 公司{{ flying ? '飞行中' : '行动中' }}</strong>
            <small v-if="flying">正在飞往 {{ getTradeCell(state.players[state.currentSeat].position).code }} 号格</small>
            <small v-else-if="state.phase === 'duel' && duelInfo && !duelInfo.spectator && duelInfo.hintText">{{ duelInfo.hintText }}</small>
            <small v-else-if="state.phase === 'duel'">正在结算争单暗选…</small>
            <small v-else>本机自动快进，踩中你的地产将暂停请你暗选</small>
          </div>
          <div class="speed-seg" role="group" aria-label="AI 行动速度">
            <button type="button" :class="{ on: aiSpeed === 'normal' }" @click="emit('update-speed', 'normal')">1× 常规</button>
            <button type="button" :class="{ on: aiSpeed === 'fast' }" @click="emit('update-speed', 'fast')">
              <AppIcon name="fast-forward" :size="13" /> 4× 快进
            </button>
          </div>
        </div>
      </div>

      <!-- 真人作为驻守方的争单（即便处于 AI 回合也优先弹出） -->
      <template v-else-if="state.phase === 'duel' && state.pendingDuelOpponent === humanSeat">
        <div class="stage-head">
          <AppIcon name="shield" :size="18" />
          <strong>争单暗选 · 你驻守 {{ duelInfo && !duelInfo.spectator ? duelInfo.cellLabel : '' }}</strong>
          <span class="role-tag">驻守方 · 猜中来客</span>
        </div>
        <div v-if="duelInfo && !duelInfo.spectator" class="duel-content">
          <p class="duel-tip">来客 {{ duelInfo.opponent }} · {{ TRADE_COMPANY_NAMES[duelInfo.opponent ?? 'A'] }}（双方一致你赢 1 万）</p>
          <p v-if="duelInfo.hintText" class="hint-banner"><AppIcon name="sparkles" :size="14" /> {{ duelInfo.hintText }}</p>
          <div v-if="duelInfo.recent.length" class="recent-row">
            <span class="recent-label">对手近况：</span>
            <span v-for="(r, i) in duelInfo.recent" :key="i" class="recent-chip" :class="{ win: r.won }">
              第{{ r.round }}轮 {{ r.choiceText }}{{ r.won ? '✓' : '✗' }}
            </span>
          </div>
          <div class="duel-buttons">
            <button type="button" class="btn btn-trade route-btn" @click="emit('duel', 'passenger')">
              <AppIcon name="users" :size="18" /> 客运
            </button>
            <button type="button" class="btn btn-secondary route-btn" @click="emit('duel', 'cargo')">
              <AppIcon name="package" :size="18" /> 货运
            </button>
          </div>
        </div>
      </template>

      <!-- 真人掷骰 -->
      <div v-else-if="state.phase === 'roll'" class="roll-box">
        <div class="roll-main-row">
          <button type="button" class="btn btn-trade roll-btn" @click="emit('roll')">
            <AppIcon name="dices" :size="22" />
            <span>掷双骰</span>
          </button>
          <label class="auto-roll-switch">
            <input
              type="checkbox"
              :checked="autoRoll"
              @change="emit('update-auto-roll', ($event.target as HTMLInputElement).checked)"
            />
            <span>5s 自动掷</span>
            <b v-if="autoRoll" class="num">{{ autoRollCountdown }}s</b>
          </label>
        </div>
        <div class="speed-row">
          <span class="muted-label">AI 速度</span>
          <div class="speed-seg" role="group" aria-label="AI 行动速度">
            <button type="button" :class="{ on: aiSpeed === 'normal' }" @click="emit('update-speed', 'normal')">1× 常规</button>
            <button type="button" :class="{ on: aiSpeed === 'fast' }" @click="emit('update-speed', 'fast')">
              <AppIcon name="fast-forward" :size="13" /> 4× 快进
            </button>
          </div>
        </div>
      </div>

      <!-- 真人落点决策 -->
      <div v-else-if="state.phase === 'landing_decision'" class="landing-box">
        <div v-if="buyInfo" class="decision-card">
          <div class="decision-title">
            <strong>购入 {{ buyInfo.cell.code }} {{ buyInfo.cell.industry ? INDUSTRY_LABELS[buyInfo.cell.industry] : '' }} 站</strong>
            <span class="num price-pill">{{ formatWan(buyInfo.price) }}</span>
          </div>
          <p class="decision-desc num">
            支付 {{ formatWan(buyInfo.price) }}，剩余 {{ formatWan(buyInfo.cashAfter) }}，净资产不变（基础租金 {{ formatWan(buyInfo.rent) }}）
          </p>
          <div class="btn-pair">
            <button type="button" class="btn btn-trade" :disabled="!buyInfo.canAfford" @click="emit('landing', 'buy')">
              {{ buyInfo.canAfford ? '买入地契' : '现金不足' }}
            </button>
            <button type="button" class="btn btn-ghost" @click="emit('landing', 'pass')">放弃</button>
          </div>
        </div>

        <div v-else-if="airportInfo" class="decision-card">
          <div class="decision-title">
            <strong>支线机场 · 直飞 {{ airportInfo.target.code }} 旅游站</strong>
          </div>
          <p class="decision-desc num">
            付 {{ formatWan(AIRPORT_FEE) }} 航线费 + {{ formatWan(airportInfo.targetPrice) }} 购入 {{ airportInfo.target.code }} 旅游站（共 {{ formatWan(airportInfo.total) }}），剩余 {{ formatWan(humanPlayer.cash - airportInfo.total) }}
          </p>
          <div class="btn-pair">
            <button
              type="button"
              class="btn btn-trade"
              :disabled="!airportInfo.canAfford"
              @click="emit('landing', 'airport-buy')"
            >
              {{ airportInfo.canAfford ? `付 ${formatWan(airportInfo.total)} 飞购` : '现金不足' }}
            </button>
            <button type="button" class="btn btn-ghost" @click="emit('landing', 'stay')">免费停留</button>
          </div>
        </div>

        <div v-else-if="jumpInfo" class="decision-card">
          <div class="decision-title">
            <strong>同色连锁 · {{ jumpInfo.chainLabel }} {{ jumpInfo.chainCount }} 座触发跳航</strong>
          </div>
          <div class="jump-options">
            <button type="button" class="btn btn-secondary jump-btn" @click="emit('landing', 'stay')">
              原地停留 {{ jumpInfo.cell.code }}
            </button>
            <button type="button" class="btn btn-trade jump-btn" @click="emit('landing', 'cargo')">
              运货飞往 {{ jumpInfo.target.code }} 领 +{{ formatWan(JUMP_CARGO_INCOME) }}（免租）
            </button>
            <button
              type="button"
              class="btn btn-primary jump-btn"
              :disabled="jumpInfo.snatchDisabled"
              @click="emit('landing', 'snatch')"
            >
              抢购 {{ jumpInfo.target.code }} 付 {{ formatWan(jumpInfo.snatchPrice) }}（放弃分红、免租）
            </button>
            <p v-if="jumpInfo.snatchDisabled" class="disabled-reason">不可抢购：{{ jumpInfo.disabledReason }}</p>
          </div>
        </div>

        <p v-else class="muted-hint">正在处理落点…</p>
      </div>

      <!-- 赤字强卖 -->
      <div v-else-if="state.phase === 'forced_sell'" class="sell-box">
        <div class="deficit-banner">
          <AppIcon name="triangle-alert" :size="18" />
          <span v-if="deficitInfo.deficit > 0">
            现金为负（{{ formatWan(humanPlayer.cash) }}），清偿缺口还差
            <b class="num">{{ formatWan(deficitInfo.deficit) }}</b>
          </span>
          <span v-else>请选择名下地产八折变现</span>
        </div>
        <ul class="sell-list">
          <li v-for="item in deficitInfo.cells" :key="item.idx" class="sell-item">
            <div class="sell-meta">
              <strong>{{ item.cell.code }} {{ item.cell.industry ? INDUSTRY_LABELS[item.cell.industry] : '' }} L{{ state.ownership[String(item.idx)]?.level ?? 0 }}</strong>
              <small class="num">实付 {{ formatWan(item.paid) }} · 八折变现 <b>{{ formatWan(item.sell) }}</b></small>
            </div>
            <button
              type="button"
              class="btn btn-trade sell-btn"
              :disabled="deficitInfo.deficit > 0 && item.sell === 0"
              @click="emit('forced-sell', item.idx)"
            >
              卖出 +{{ formatWan(item.sell) }}
            </button>
          </li>
        </ul>
      </div>

      <!-- 真人作为来客的争单 -->
      <div v-else-if="state.phase === 'duel' && isMyTurn && duelInfo && !duelInfo.spectator" class="duel-box">
        <div class="stage-head">
          <AppIcon name="compass" :size="18" />
          <strong>争单暗选 · 你作为来客挑战 {{ duelInfo.opponent }} 公司</strong>
          <span class="role-tag">来客 · 路线不同则赢</span>
        </div>
        <p class="duel-tip">{{ duelInfo.hintText ? '' : '明牌规则：双方选同一路线由驻守方得 1 万订单，不同则你（来客）得 1 万。' }}</p>
        <p v-if="duelInfo.hintText" class="hint-banner"><AppIcon name="sparkles" :size="14" /> {{ duelInfo.hintText }}</p>
        <div v-if="duelInfo.recent.length" class="recent-row">
          <span class="recent-label">对手近 3 次：</span>
          <span v-for="(r, i) in duelInfo.recent" :key="i" class="recent-chip" :class="{ win: r.won }">
            第{{ r.round }}轮 {{ r.choiceText }}{{ r.won ? '✓' : '✗' }}
          </span>
        </div>
        <div class="duel-buttons">
          <button type="button" class="btn btn-trade route-btn" @click="emit('duel', 'passenger')">
            <AppIcon name="users" :size="18" /> 客运
          </button>
          <button type="button" class="btn btn-secondary route-btn" @click="emit('duel', 'cargo')">
            <AppIcon name="package" :size="18" /> 货运
          </button>
        </div>
      </div>

      <!-- 扩建 -->
      <div v-else-if="state.phase === 'upgrade'" class="upgrade-box">
        <div class="stage-head">
          <AppIcon name="landmark" :size="17" />
          <strong>远程扩建（本回合可升 1 次，每级 1 万）</strong>
        </div>
        <ul v-if="upgradeInfo.length" class="upgrade-list">
          <li v-for="u in upgradeInfo" :key="u.idx" class="upgrade-item">
            <div class="upgrade-meta">
              <strong>{{ u.code }} {{ u.label }} · L{{ u.level }}→L{{ u.nextLevel }}</strong>
              <small class="num">租金 {{ u.currentRent }} → {{ u.nextRent }}</small>
            </div>
            <button
              type="button"
              class="btn btn-trade up-btn"
              :disabled="u.disabled"
              @click="emit('upgrade', u.idx)"
            >
              花 {{ formatWan(UPGRADE_COST) }} 升至 L{{ u.nextLevel }}
            </button>
          </li>
        </ul>
        <p v-else class="muted-hint">名下暂无可扩建地产（需 L3 以下且现金充足）</p>
        <button type="button" class="btn btn-ghost skip-up-btn" @click="emit('upgrade', null)">
          跳过扩建，结束回合
        </button>
      </div>

      <!-- 对局结束 -->
      <div v-else class="finished-box">
        <strong>本局经营已结束</strong>
        <p>正在为你呈现商会结算账本…</p>
      </div>
    </div>
    </div>
  </section>
</template>

<style scoped>
.deck-main {
  flex: 1;
  min-width: 0;
  height: 100%;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.trade-deck {
  flex: 0 0 206px;
  height: 206px;
  overflow: hidden;
  background: var(--trade-ticket);
  border-top: 2px solid var(--trade-brass-line);
  box-shadow: 0 -4px 16px rgba(25, 51, 74, 0.12);
}

@media (max-height: 700px) {
  .trade-deck {
    flex-basis: 184px;
    height: 184px;
  }
}

@media (max-height: 600px) {
  .trade-deck {
    flex-basis: 162px;
    height: 162px;
  }
}

.deck-ledger-strip {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 6px 12px 5px 20px;
  background: #f4ecda;
  border-bottom: 1px solid rgba(122, 90, 20, 0.2);
}

.deck-ledger-strip > div:not(.countdown-slot) {
  display: flex;
  flex-direction: column;
  line-height: 1.2;
}

.deck-ledger-strip small {
  font-size: 10px;
  color: var(--ink-soft);
}

.deck-ledger-strip strong {
  font-size: var(--text-sm);
  color: var(--trade-brass-ink);
}

.countdown-slot {
  margin-left: auto;
}

.timeout-pill {
  display: inline-block;
  padding: 3px 7px;
  border-radius: var(--radius-pill);
  background: var(--stamp-red-soft);
  color: var(--stamp-red);
  font-size: 11px;
  font-weight: 700;
}

.deck-body {
  flex: 1 1 0;
  min-height: 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  padding: 8px 12px calc(8px + var(--safe-bottom)) 22px;
}

.deck-body > * {
  margin-block: auto;
}

/* roll */
.roll-box {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.roll-main-row {
  display: flex;
  align-items: center;
  gap: 10px;
}

.roll-btn {
  flex: 1;
  height: 52px;
  font-size: var(--text-lg);
  font-weight: 800;
  gap: 8px;
}

.auto-roll-switch {
  display: flex;
  align-items: center;
  gap: 5px;
  font-size: var(--text-xs);
  font-weight: 700;
  color: var(--ink-soft);
  padding: 6px 8px;
  border: 1px solid var(--ink-line);
  border-radius: var(--radius-sm);
  min-height: 44px;
  cursor: pointer;
}

.auto-roll-switch input {
  accent-color: var(--trade-brass);
  width: 16px;
  height: 16px;
}

.speed-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.muted-label {
  font-size: var(--text-xs);
  color: var(--ink-soft);
  font-weight: 600;
}

.speed-seg {
  display: inline-flex;
  border: 1px solid var(--trade-brass-line);
  border-radius: var(--radius-pill);
  overflow: hidden;
  background: var(--trade-ticket);
}

.speed-seg button {
  min-height: 32px;
  padding: 3px 10px;
  font-size: 11.5px;
  font-weight: 700;
  color: var(--trade-brass-ink);
  display: inline-flex;
  align-items: center;
  gap: 3px;
}

.speed-seg button.on {
  background: var(--trade-brass);
  color: #fff;
}

/* AI box */
.ai-turn-box {
  padding: 4px 0;
}

.ai-turn-line {
  display: flex;
  align-items: center;
  gap: 9px;
}

.ai-badge {
  width: 34px;
  height: 34px;
  border-radius: 50%;
  color: #fff;
  font-weight: 900;
  font-size: var(--text-md);
  display: grid;
  place-items: center;
  flex-shrink: 0;
}

.ai-turn-text {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.ai-turn-text strong {
  font-size: var(--text-sm);
}

.ai-turn-text small {
  font-size: 11px;
  color: var(--ink-soft);
  line-height: 1.35;
}

/* decision cards */
.decision-title {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  margin-bottom: 4px;
}

.decision-title strong {
  font-size: var(--text-sm);
}

.price-pill {
  padding: 2px 8px;
  border-radius: var(--radius-pill);
  background: var(--trade-brass-soft);
  color: var(--trade-brass-ink);
  font-weight: 800;
  font-size: var(--text-sm);
}

.decision-desc {
  font-size: var(--text-xs);
  color: var(--ink-soft);
  margin: 0 0 8px;
  line-height: 1.45;
}

.btn-pair {
  display: grid;
  grid-template-columns: 1.5fr 1fr;
  gap: 8px;
}

.jump-options {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-top: 6px;
}

.jump-btn {
  width: 100%;
  font-size: var(--text-xs);
  white-space: normal;
  line-height: 1.3;
  min-height: 42px;
}

.disabled-reason {
  font-size: 11px;
  color: var(--stamp-red);
  margin: 0;
}

/* forced sell */
.deficit-banner {
  display: flex;
  align-items: center;
  gap: 6px;
  background: var(--stamp-red-soft);
  color: var(--stamp-red);
  padding: 7px 10px;
  border-radius: var(--radius-sm);
  font-size: var(--text-xs);
  font-weight: 700;
  margin-bottom: 8px;
}

.sell-list,
.upgrade-list {
  list-style: none;
  padding: 0;
  margin: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-height: 172px;
  overflow-y: auto;
}

.sell-item,
.upgrade-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 8px;
  background: #fff;
  border: 1px solid var(--ink-line);
  border-radius: var(--radius-sm);
}

.sell-meta,
.upgrade-meta {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.sell-meta strong,
.upgrade-meta strong {
  font-size: var(--text-xs);
}

.sell-meta small,
.upgrade-meta small {
  font-size: 11px;
  color: var(--ink-soft);
}

.sell-btn,
.up-btn {
  min-height: 40px;
  font-size: 11.5px;
  padding: 4px 10px;
  white-space: nowrap;
  flex-shrink: 0;
}

/* duel */
.stage-head {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  margin-bottom: 6px;
}

.stage-head strong {
  font-size: var(--text-sm);
}

.role-tag {
  font-size: 10.5px;
  padding: 2px 7px;
  border-radius: var(--radius-pill);
  background: var(--trade-brass-soft);
  color: var(--trade-brass-ink);
  font-weight: 700;
}

.duel-tip {
  font-size: 11.5px;
  color: var(--ink-soft);
  margin: 0 0 6px;
}

.hint-banner {
  display: flex;
  align-items: center;
  gap: 5px;
  background: #eef6f3;
  color: #236b58;
  padding: 5px 8px;
  border-radius: var(--radius-sm);
  font-size: var(--text-xs);
  font-weight: 700;
  margin: 0 0 6px;
}

.recent-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px;
  margin-bottom: 8px;
}

.recent-label {
  font-size: 11px;
  color: var(--ink-soft);
}

.recent-chip {
  font-size: 10.5px;
  padding: 2px 6px;
  border-radius: 4px;
  background: #f1f3f5;
  color: var(--ink-soft);
}

.recent-chip.win {
  background: #e4f4ee;
  color: #236b58;
  font-weight: 700;
}

.duel-buttons {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px;
}

.route-btn {
  height: 48px;
  font-size: var(--text-md);
  font-weight: 800;
  gap: 6px;
}

/* reveal */
.duel-reveal-card {
  padding: 8px 10px;
  border-radius: var(--radius-md);
  background: #fffaf0;
  border: 2px solid var(--trade-brass);
}

.reveal-head {
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--trade-brass-ink);
  font-size: var(--text-sm);
  margin-bottom: 5px;
}

.reveal-grid {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  font-size: var(--text-xs);
  margin: 0 0 4px;
}

.reveal-prize {
  font-size: var(--text-xs);
  color: var(--ink);
  margin: 0 0 8px;
  font-weight: 600;
}

.reveal-btn {
  width: 100%;
  min-height: 40px;
}

.skip-up-btn {
  width: 100%;
  margin-top: 8px;
  min-height: 42px;
}

.muted-hint {
  font-size: var(--text-xs);
  color: var(--ink-soft);
  margin: 4px 0 8px;
}

.finished-box {
  text-align: center;
  padding: 8px 0;
  font-size: var(--text-xs);
  color: var(--ink-soft);
}
</style>
