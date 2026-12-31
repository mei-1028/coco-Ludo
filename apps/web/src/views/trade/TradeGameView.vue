<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import type { Seat } from '@ludo/rules'
import {
  getTradeCell,
  computeRent,
  netWorth,
  countOwnedIndustry,
  formatWan,
  INDUSTRY_LABELS,
  AIRPORT_FEE,
} from '@ludo/rules'
import type { TradeDuelVariant } from '../../composables/useTradeGame'
import {
  useTradeGame,
  hasSavedGame,
  TRADE_COMPANY_NAMES,
} from '../../composables/useTradeGame'
import TradeTopBar from '../../components/trade/TradeTopBar.vue'
import TradeBoard from '../../components/trade/TradeBoard.vue'
import TradeActionDeck from '../../components/trade/TradeActionDeck.vue'
import TradeLedgerModal from '../../components/trade/TradeLedgerModal.vue'
import TradeSettlement from '../../components/trade/TradeSettlement.vue'
import {
  AppIcon,
  RulesHelpModal,
  SettingsModal,
  BaseModal,
  PlaneToken,
  TradeSectorBadge,
} from '../../components/common'

const route = useRoute()
const router = useRouter()

const session = useTradeGame()
const {
  state,
  humanSeat,
  duelVariant,
  aiSpeed,
  flight,
  autoRoll,
  autoRollCountdown,
  turnCountdown,
  lastDuelReveal,
  events,
} = session

const helpOpen = ref(false)
const settingsOpen = ref(false)
const ledgerOpen = ref(false)
const selectedCell = ref<number | null>(null)
const compact = ref(
  typeof window !== 'undefined' ? window.innerWidth <= 359 || window.innerHeight <= 680 : false,
)

function onResize() {
  compact.value = window.innerWidth <= 359 || window.innerHeight <= 680
}

onMounted(() => {
  window.addEventListener('resize', onResize)
  const variantParam: TradeDuelVariant = route.query.variant === 'baseline' ? 'baseline' : 'hint'
  if (route.query.fresh === '1') {
    const qSeat = route.query.seat
    const validSeat: Seat | undefined = qSeat === 'A' || qSeat === 'B' || qSeat === 'C' || qSeat === 'D' ? qSeat : undefined
    session.startNewGame({ ...(validSeat ? { seat: validSeat } : {}), duelVariant: variantParam })
  } else if (hasSavedGame()) {
    const loaded = session.loadSavedGame()
    if (!loaded) session.startNewGame({ duelVariant: variantParam })
  } else {
    session.startNewGame({ duelVariant: variantParam })
  }
})

onBeforeUnmount(() => {
  window.removeEventListener('resize', onResize)
  session.returnToHomeCleanup()
  session.destroy()
})

function navigate(path: string) {
  try {
    const resolved = router.resolve(path)
    if (resolved.matched.length > 0) {
      void router.push(path)
      return
    }
  } catch {
    // Fallback below
  }
  window.location.href = path
}

function handleExitToHome() {
  session.returnToHomeCleanup()
  session.destroy()
  navigate('/trade')
}

function handleRestart() {
  session.startNewGame({ seat: humanSeat.value, duelVariant: duelVariant.value })
}

const deedDetail = computed(() => {
  if (selectedCell.value === null || !state.value) return null
  const idx = selectedCell.value
  const s = state.value
  const cell = getTradeCell(idx)
  const own = s.ownership[String(idx)]
  const occupants = s.activeSeats
    .filter((seat) => s.players[seat].position === idx)
    .map((seat) => ({ seat, name: TRADE_COMPANY_NAMES[seat], cash: s.players[seat].cash, worth: netWorth(s, seat) }))

  let currentRent = 0
  let nextRent = 0
  let chainCount = 0
  if (cell.kind === 'property' && cell.industry) {
    if (own) {
      currentRent = computeRent(s, idx)
      const simulated = {
        ...s,
        ownership: {
          ...s.ownership,
          [String(idx)]: { ...own, level: Math.min(3, own.level + 1) },
        },
      }
      nextRent = own.level < 3 ? computeRent(simulated, idx) : currentRent
      chainCount = countOwnedIndustry(s, own.owner, cell.industry)
    }
  }

  const jumpTarget = cell.kind === 'property' ? getTradeCell((cell.index + 8) % 32) : null
  const airportTarget = cell.airportTarget !== undefined ? getTradeCell(cell.airportTarget) : null
  return { idx, cell, own, occupants, currentRent, nextRent, chainCount, jumpTarget, airportTarget }
})

</script>

<template>
  <div class="theme-trade game-page">
    <template v-if="state">
      <TradeTopBar
        :state="state"
        :human-seat="humanSeat"
        @open-help="helpOpen = true"
        @open-settings="settingsOpen = true"
        @open-ledger="ledgerOpen = true"
        @exit="handleExitToHome"
      />

      <main class="board-stage">
        <TradeBoard
          :state="state"
          :human-seat="humanSeat"
          :compact="compact"
          :selected-cell="selectedCell"
          :flight="flight"
          @select-cell="selectedCell = $event"
          @open-ledger="ledgerOpen = true"
        />

        <!-- 最近行动简讯条（避免遮挡棋盘，仅单行可展开查看最近5条） -->
        <div v-if="events.length" class="ticker-line">
          <AppIcon name="clock" :size="12" />
          <span class="ticker-text">{{ events[0]?.text }}</span>
          <button type="button" class="ticker-more" @click="ledgerOpen = true">账本</button>
        </div>
      </main>

      <TradeActionDeck
        :state="state"
        :human-seat="humanSeat"
        :duel-variant="duelVariant"
        :ai-speed="aiSpeed"
        :flying="!!flight"
        :auto-roll="autoRoll"
        :auto-roll-countdown="autoRollCountdown"
        :turn-countdown="turnCountdown"
        :last-duel-reveal="lastDuelReveal"
        @roll="session.rollHumanDice()"
        @landing="session.chooseLanding($event)"
        @forced-sell="session.forcedSellCell($event)"
        @duel="session.submitHumanDuel($event)"
        @upgrade="session.upgradeCell($event)"
        @update-speed="session.setAiSpeed($event)"
        @update-auto-roll="session.setAutoRoll($event)"
        @dismiss-duel-reveal="session.dismissDuelReveal()"
      />

      <!-- 地契 / 特殊格详情弹窗 -->
      <BaseModal
        :open="selectedCell !== null"
        :title="deedDetail ? `航图地块 ${deedDetail.cell.code}` : '地块详情'"
        @update:open="(v: boolean) => { if (!v) selectedCell = null }"
      >
        <div v-if="deedDetail" class="deed-detail">
          <div class="deed-hero">
            <TradeSectorBadge
              v-if="deedDetail.cell.kind === 'property' && deedDetail.cell.industry"
              :sector="deedDetail.cell.industry"
              :level="deedDetail.own?.level ?? 0"
              :owner="deedDetail.own?.owner ?? null"
              :size="46"
            />
            <div v-else class="special-hero-icon" :class="`kind-${deedDetail.cell.kind}`">
              <AppIcon
                :name="deedDetail.cell.kind === 'airport' ? 'plane' : deedDetail.cell.kind === 'contract' ? 'mail' : deedDetail.cell.kind === 'apron' ? 'anchor' : 'flag'"
                :size="26"
              />
            </div>
            <div class="deed-hero-meta">
              <strong>{{ deedDetail.cell.code }} · {{ deedDetail.cell.kind === 'property' && deedDetail.cell.industry ? INDUSTRY_LABELS[deedDetail.cell.industry] + '站' : deedDetail.cell.kind === 'start' ? (deedDetail.cell.startSeat ?? '') + ' 公司起点' : deedDetail.cell.kind === 'airport' ? '支线机场' : deedDetail.cell.kind === 'contract' ? '邮运合同' : '停机坪休整区' }}</strong>
              <small v-if="deedDetail.cell.kind === 'property'">
                {{ deedDetail.own ? `业主：${deedDetail.own.owner} 公司（${TRADE_COMPANY_NAMES[deedDetail.own.owner]}）· 等级 L${deedDetail.own.level}` : '空置待售（无人持有）' }}
              </small>
            </div>
          </div>

          <template v-if="deedDetail.cell.kind === 'property'">
            <ul class="kv-list">
              <li><span>地价</span><strong class="num">{{ formatWan(deedDetail.cell.price) }}</strong></li>
              <li><span>当前租金</span><strong class="num">{{ deedDetail.own ? formatWan(deedDetail.currentRent) : '（未售，成交后 ' + formatWan(Math.round(deedDetail.cell.price * 0.2)) + ' 起）' }}</strong></li>
              <li>
                <span>下一级租金</span>
                <strong class="num">
                  {{ deedDetail.own ? (deedDetail.own.level < 3 ? formatWan(deedDetail.nextRent) : '已满级 L3') : '扩建 L1 后 ' + formatWan(Math.round(deedDetail.cell.price * 0.2) + 6 + (deedDetail.chainCount >= 2 ? 4 : 0)) }}
                </strong>
              </li>
              <li>
                <span>产业连锁</span>
                <strong>{{ deedDetail.own ? `${deedDetail.cell.industry ? INDUSTRY_LABELS[deedDetail.cell.industry] : ''}已集 ${deedDetail.chainCount} 座 · ${deedDetail.chainCount >= 2 ? '连锁生效（+0.4万租/可跳航）' : '再购 1 座可激活连锁'}` : '业主购得后计算同产业座数' }}</strong>
              </li>
              <li v-if="deedDetail.jumpTarget">
                <span>跳航目标</span>
                <strong>前方同色站 {{ deedDetail.jumpTarget.code }}（{{ deedDetail.jumpTarget.industry ? INDUSTRY_LABELS[deedDetail.jumpTarget.industry] : '' }}）</strong>
              </li>
              <li v-if="deedDetail.own">
                <span>实付成本</span>
                <strong class="num">{{ formatWan(deedDetail.own.paidCost) }}</strong>
              </li>
            </ul>
          </template>

          <template v-else-if="deedDetail.cell.kind === 'airport' && deedDetail.airportTarget">
            <p class="special-desc">降落支线机场可付 {{ formatWan(AIRPORT_FEE) }} 航线费直飞 <b>{{ deedDetail.airportTarget.code }} 旅游站</b>（地价 {{ formatWan(deedDetail.airportTarget.price) }}），也可免费停留。</p>
          </template>
          <template v-else-if="deedDetail.cell.kind === 'contract'">
            <p class="special-desc">自然降落即获银行邮运合同奖励 <b>+1万</b>，无租金、无争单。</p>
          </template>
          <template v-else-if="deedDetail.cell.kind === 'apron'">
            <p class="special-desc">停机坪休整格，无资金变动。</p>
          </template>
          <template v-else-if="deedDetail.cell.kind === 'start'">
            <p class="special-desc">{{ deedDetail.cell.startSeat }} 公司总部起点。经过不计骰程额外收益，满圈按累计骰程发放 6.5万 分红。</p>
          </template>

          <h4 class="occ-title">同格停放的飞机（{{ deedDetail.occupants.length }} 架）</h4>
          <div v-if="deedDetail.occupants.length" class="occ-list">
            <div v-for="o in deedDetail.occupants" :key="o.seat" class="occ-chip">
              <PlaneToken theme="trade" :seat="o.seat" :badge="''" :size="24" :compact="true" />
              <span>{{ o.seat }} · {{ o.name }}{{ o.seat === humanSeat ? '（你）' : '' }}</span>
            </div>
          </div>
          <p v-else class="occ-empty text-muted">当前没有其他飞机停在此格</p>
        </div>
      </BaseModal>

      <TradeLedgerModal
        :open="ledgerOpen"
        :state="state"
        :human-seat="humanSeat"
        @update:open="ledgerOpen = $event"
      />

      <TradeSettlement
        v-if="!flight && state.phase === 'finished'"
        :state="state"
        :human-seat="humanSeat"
        @restart="handleRestart"
        @home="handleExitToHome"
      />
    </template>

    <div v-else class="loading-state">
      <p>正在准备商会航图…</p>
      <button type="button" class="btn btn-trade" @click="session.startNewGame()">立即开局</button>
    </div>

    <RulesHelpModal :open="helpOpen" theme="trade" @update:open="helpOpen = $event" />
    <SettingsModal :open="settingsOpen" :show-auto-move="false" @update:open="settingsOpen = $event" />
  </div>
</template>

<style scoped>
.game-page {
  height: 100dvh;
  max-height: 100dvh;
  background: var(--color-bg);
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.board-stage {
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
  flex-direction: column;
  justify-content: flex-start;
  align-items: center;
  padding: 4px 0 4px;
  gap: 4px;
  overflow-y: auto;
}

.ticker-line {
  width: 100%;
  padding: 0 14px;
  display: flex;
  align-items: center;
  gap: 5px;
  font-size: 11px;
  color: var(--ink-soft);
}

.ticker-text {
  flex: 1;
  min-width: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.ticker-more {
  font-size: 11px;
  font-weight: 700;
  color: var(--trade-brass-ink);
  min-height: 28px;
  min-width: 40px;
  padding: 0 6px;
}

.deed-detail {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.deed-hero {
  display: flex;
  align-items: center;
  gap: 12px;
}

.special-hero-icon {
  width: 46px;
  height: 46px;
  border-radius: var(--radius-sm);
  display: grid;
  place-items: center;
  background: #e5edf5;
  color: #1d5b9b;
  flex-shrink: 0;
}

.special-hero-icon.kind-contract { background: #fff5d9; color: #7a5a14; }
.special-hero-icon.kind-apron { background: #eef1f3; color: #41596e; }
.special-hero-icon.kind-start { background: #f6efda; color: #765a14; }

.deed-hero-meta {
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.deed-hero-meta strong {
  font-size: var(--text-md);
}

.deed-hero-meta small {
  font-size: var(--text-xs);
  color: var(--ink-soft);
}

.kv-list {
  list-style: none;
  padding: 0;
  margin: 0;
  display: flex;
  flex-direction: column;
  border: 1px solid var(--ink-line);
  border-radius: var(--radius-sm);
  overflow: hidden;
}

.kv-list li {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 10px;
  padding: 7px 10px;
  font-size: var(--text-xs);
  background: #fff;
  border-bottom: 1px solid var(--ink-line);
}

.kv-list li:last-child {
  border-bottom: none;
}

.kv-list li span {
  color: var(--ink-soft);
  flex-shrink: 0;
}

.kv-list li strong {
  text-align: right;
}

.special-desc {
  font-size: var(--text-xs);
  color: var(--ink-soft);
  line-height: 1.55;
  margin: 0;
}

.occ-title {
  margin: 2px 0 0;
  font-size: var(--text-xs);
  color: var(--trade-brass-ink);
}

.occ-list {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.occ-chip {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: var(--text-xs);
  padding: 4px 8px;
  background: #fff;
  border-radius: var(--radius-sm);
  border: 1px solid var(--ink-line);
}

.occ-empty {
  font-size: var(--text-xs);
  margin: 0;
}

.loading-state {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  padding: 24px;
}
</style>
