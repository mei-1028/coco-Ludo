<script setup lang="ts">
import { computed, ref } from 'vue'
import {
  SEAT_META,
  FORCED_TICKET_PROMPT,
  STOP_AT_ENTRY_TEXT,
  type IslandsState,
  type LegalMove,
  type PlaneId,
  type Seat,
} from '@ludo/rules'
import { AppIcon, DiceFace } from '../common'
import type { IslandsFeedItem, IslandsPlayerView } from '../../composables/useIslandsLocal'

const props = withDefaults(
  defineProps<{
    state: IslandsState
    players: Record<Seat, IslandsPlayerView>
    mySeat?: Seat | null
    isMyTurn: boolean
    legalMoves: LegalMove[]
    selectedDelta: -1 | 0 | 1
    selectedPlaneId: PlaneId | null
    flying?: boolean
    rolling?: boolean
    submitting?: boolean
    remainingSeconds?: number | null
    feed: readonly IslandsFeedItem[]
    disabledReason?: string
  }>(),
  {
    mySeat: null,
    rolling: false,
    submitting: false,
    remainingSeconds: null,
    disabledReason: '',
  },
)

const emit = defineEmits<{
  roll: []
  'select-delta': [delta: -1 | 0 | 1]
  'select-plane': [planeId: PlaneId]
  'confirm-move': []
}>()

const feedExpanded = ref(false)
const latestFeed = computed(() => props.feed[0])
const recentFeed = computed(() => props.feed.slice(0, 5))

const currentPlayerName = computed(
  () => props.players[props.state.currentSeat]?.nickname || SEAT_META[props.state.currentSeat].squadronName,
)

const isExpress = computed(() => props.state.mode === 'express')
const myTickets = computed(() => props.state.teams[props.state.currentSeat]?.tickets ?? 0)

const rollValue = computed<1 | 2 | 3 | 4 | 5 | 6 | null>(() => {
  const r = props.state.lastRoll
  return r && r >= 1 && r <= 6 ? (r as 1 | 2 | 3 | 4 | 5 | 6) : null
})

const hasForcedTicketTakeoff = computed(
  () => props.state.phase === 'awaiting-move' && props.legalMoves.some((m) => m.forcedTicketTakeoff),
)

function deltaAvailable(delta: -1 | 0 | 1): boolean {
  const r = props.state.lastRoll ?? 0
  if (r + delta < 1 || r + delta > 6) return false
  return props.legalMoves.some((m) => m.delta === delta)
}

const deltaOptions = computed(() => {
  const r = props.state.lastRoll ?? 0
  return [
    { delta: -1 as const, label: '-1', sub: `${r - 1} 点` },
    { delta: 0 as const, label: String(r || '原'), sub: '原点数' },
    { delta: 1 as const, label: '+1', sub: `${r + 1} 点` },
  ].map((item) => ({
    ...item,
    disabled: item.delta !== 0 ? !deltaAvailable(item.delta) : !props.legalMoves.some((m) => m.delta === 0),
    active: props.selectedDelta === item.delta,
    ticketHint: isExpress.value && myTickets.value > 0 ? '·1票' : '',
  }))
})

const deltaMoves = computed(() => props.legalMoves.filter((m) => m.delta === props.selectedDelta))

const activeMove = computed<LegalMove | null>(() => {
  return (
    deltaMoves.value.find(
      (m) => m.planeId === props.selectedPlaneId || m.equivalentPlaneIds.includes(props.selectedPlaneId as PlaneId),
    ) ?? null
  )
})

function describeMove(m: LegalMove): string[] {
  const tags: string[] = []
  const pv = m.preview
  if (m.isTakeoff) tags.push('起飞')
  if (pv.flyoverType === 'cross-sea') tags.push('跨海 +12')
  else if (pv.flyoverType === 'jump') tags.push('跳色 +4')
  else if (pv.flyoverType === 'stop-at-entry') tags.push(STOP_AT_ENTRY_TEXT)
  if (pv.capturedPlaneIds.length > 0) tags.push(`撞回 ${pv.capturedPlaneIds.length} 架`)
  if (pv.bounced) tags.push(`回弹 ${pv.bounceCells} 格`)
  if (pv.delivered) tags.push('精准送达')
  else if (pv.landsInSafeHarbor) tags.push('进入安全港')
  if (pv.ticketDelta > 0) tags.push(`返还 ${pv.ticketDelta} 票`)
  if (tags.length === 0) tags.push(`前进 ${Math.max(0, m.toProgress - m.fromProgress)} 格`)
  return tags
}

function planeLabel(m: LegalMove): string {
  const num = m.planeId.split('-')[1] ?? '1'
  return `${num} 号机`
}

const confirmCostText = computed(() => {
  if (activeMove.value && activeMove.value.ticketCost > 0) return '确认飞行 · 用 1 张风票'
  return '确认飞行 · 不耗票'
})

const countdownUrgent = computed(
  () => props.remainingSeconds !== null && props.remainingSeconds !== undefined && props.remainingSeconds <= 5,
)

const canConfirm = computed(
  () =>
    props.isMyTurn &&
    props.state.phase === 'awaiting-move' &&
    Boolean(activeMove.value) &&
    !props.submitting,
)

function onSelectDelta(delta: -1 | 0 | 1, disabled: boolean) {
  if (disabled) return
  emit('select-delta', delta)
}
</script>

<template>
  <section class="islands-controls" aria-label="操作面板">
    <!-- Event summary bar -->
    <div class="feed-box">
      <button
        type="button"
        class="feed-latest"
        :disabled="props.feed.length <= 1"
        :aria-expanded="feedExpanded"
        @click="feedExpanded = !feedExpanded"
      >
        <AppIcon name="mail" :size="15" />
        <span class="feed-text">{{ latestFeed ? latestFeed.text : '云海邮局已就绪，准备投递' }}</span>
        <AppIcon v-if="props.feed.length > 1" :name="feedExpanded ? 'chevron-down' : 'chevron-up'" :size="15" />
      </button>
      <ul v-if="feedExpanded && recentFeed.length > 1" class="feed-list">
        <li v-for="item in recentFeed" :key="item.id">{{ item.text }}</li>
      </ul>
    </div>

    <!-- Turn + countdown row -->
    <div class="turn-row">
      <div class="turn-hint">
        <span
          class="turn-dot"
          :style="{ background: SEAT_META[props.state.currentSeat].colorHex }"
        />
        <span v-if="flying">{{ currentPlayerName }} 正在飞行…</span>
        <span v-else-if="props.state.phase === 'finished'">邮戳落章 · 本局结束</span>
        <span v-else-if="props.isMyTurn && props.state.phase === 'awaiting-roll'">轮到你掷骰</span>
        <span v-else-if="props.isMyTurn && props.state.phase === 'awaiting-move'">
          原骰 {{ props.state.lastRoll }} · 选择航线
          <em v-if="props.state.isBonusRoll" class="bonus-pill">奖励投</em>
        </span>
        <span v-else>轮到 {{ currentPlayerName }}</span>
      </div>
      <div
        v-if="props.remainingSeconds !== null && props.remainingSeconds !== undefined"
        class="countdown"
        :class="{ urgent: countdownUrgent }"
      >
        {{ props.remainingSeconds }}s
      </div>
    </div>

    <p v-if="props.disabledReason" class="disabled-reason">{{ props.disabledReason }}</p>

    <!-- Awaiting roll -->
    <div v-if="props.state.phase === 'awaiting-roll'" class="roll-area">
      <template v-if="props.isMyTurn">
        <button
          type="button"
          class="btn-primary btn-roll"
          :disabled="props.rolling || Boolean(props.submitting) || Boolean(props.disabledReason)"
          @click="emit('roll')"
        >
          <DiceFace :value="rollValue" :rolling="props.rolling" :size="36" />
          <span>{{ props.rolling ? '掷骰中…' : '掷骰子' }}</span>
        </button>
      </template>
      <div v-else class="waiting-box">
        <DiceFace :value="rollValue" :rolling="props.rolling" :size="34" />
        <span>{{ currentPlayerName }} 正在{{ props.rolling ? '掷骰…' : '思考…' }}</span>
      </div>
    </div>

    <!-- Awaiting move -->
    <div v-else-if="props.state.phase === 'awaiting-move'" class="move-area" :inert="flying">
      <template v-if="props.isMyTurn">
        <div class="move-options">
          <div v-if="hasForcedTicketTakeoff" class="forced-banner" role="status">
            <AppIcon name="triangle-alert" :size="15" />
            <span>{{ FORCED_TICKET_PROMPT }}</span>
          </div>

          <!-- Ticket / delta selector -->
          <div
            v-if="isExpress && myTickets > 0"
            class="delta-row"
            role="group"
            aria-label="风票点数调整（切换不扣票）"
          >
            <button
              v-for="opt in deltaOptions"
              :key="opt.delta"
              type="button"
              class="delta-btn"
              :class="{ active: opt.active }"
              :disabled="opt.disabled"
              :aria-pressed="opt.active"
              @click="onSelectDelta(opt.delta, opt.disabled)"
            >
              <strong>{{ opt.label }}</strong>
              <small>{{ opt.sub }}<template v-if="opt.delta !== 0 && myTickets > 0">（用票）</template></small>
            </button>
          </div>

          <!-- Candidate planes -->
          <div v-if="deltaMoves.length > 0" class="plane-cards">
            <button
              v-for="m in deltaMoves"
              :key="m.key"
              type="button"
              class="plane-card"
              :class="{ selected: activeMove?.key === m.key }"
              :style="{ '--seat-color': SEAT_META[m.seat].colorHex }"
              @click="emit('select-plane', m.planeId)"
            >
              <div class="plane-card-head">
                <strong>{{ planeLabel(m) }}</strong>
                <span class="from-to">
                  {{ m.fromProgress === -1 ? '机场' : 'P' + m.fromProgress }} →
                  {{ m.preview.delivered ? '邮局' : m.preview.finalProgress >= 51 ? '终点道' : '格' + m.preview.finalProgress }}
                </span>
              </div>
              <div class="plane-tags">
                <span v-for="(tag, i) in describeMove(m)" :key="i" class="result-tag" :class="{ danger: tag.startsWith('撞回') }">
                  {{ tag }}
                </span>
              </div>
            </button>
          </div>
          <p v-else class="empty-moves">当前点数调整下无可用航线</p>
        </div>

        <button
          type="button"
          class="btn-primary btn-confirm"
          :disabled="!canConfirm || Boolean(props.disabledReason)"
          @click="emit('confirm-move')"
        >
          {{ flying ? '飞行中…' : props.submitting ? '提交中…' : confirmCostText }}
        </button>
      </template>

      <div v-else class="waiting-box">
        <span>{{ currentPlayerName }} {{ flying ? '飞行中…' : '正在规划飞行路线…' }}</span>
      </div>
    </div>
  </section>
</template>

<style scoped>
.islands-controls {
  position: relative;
  flex: 0 0 196px;
  height: 196px;
  width: 100%;
  background: var(--paper, #fff9e9);
  border: 2px solid rgba(25, 51, 74, 0.18);
  border-radius: 14px;
  padding: 5px 8px 6px;
  color: var(--ink, #19334a);
  display: flex;
  flex-direction: column;
  gap: 4px;
  box-shadow: 0 3px 0 rgba(25, 51, 74, 0.1);
}
@media (max-height: 700px) {
  .islands-controls {
    flex-basis: 184px;
    height: 184px;
  }
}
@media (max-height: 600px) {
  .islands-controls {
    flex-basis: 162px;
    height: 162px;
  }
}
.feed-box {
  position: relative;
  flex: 0 0 auto;
  background: rgba(25, 51, 74, 0.05);
  border-radius: 8px;
}
.feed-latest {
  width: 100%;
  min-height: 24px;
  border: none;
  background: transparent;
  padding: 2px 7px;
  display: flex;
  align-items: center;
  gap: 5px;
  color: #19334a;
  font-size: 11px;
  text-align: left;
  cursor: pointer;
}
.feed-latest:disabled { cursor: default; }
.feed-text {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 700;
}
.feed-list {
  position: absolute;
  left: 0;
  right: 0;
  bottom: calc(100% + 4px);
  z-index: 30;
  margin: 0;
  padding: 6px 10px 6px 26px;
  font-size: 11px;
  color: #19334a;
  background: #fffdf6;
  border: 1.5px solid rgba(25, 51, 74, 0.25);
  border-radius: 10px;
  box-shadow: 0 -6px 18px rgba(25, 51, 74, 0.16);
  list-style: disc;
  max-height: 130px;
  overflow-y: auto;
}
.feed-list li { padding: 2px 0; }

.turn-row {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.turn-hint {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  font-weight: 800;
  min-width: 0;
}
.turn-dot {
  width: 12px;
  height: 12px;
  border-radius: 50%;
  border: 2px solid #19334a;
  flex: 0 0 auto;
}
.bonus-pill {
  font-style: normal;
  font-size: 10px;
  background: #fff2cf;
  color: #7c5600;
  padding: 1px 5px;
  border-radius: 6px;
  margin-left: 4px;
}
.countdown {
  min-width: 44px;
  text-align: center;
  padding: 2px 8px;
  border-radius: 8px;
  font-size: 14px;
  font-weight: 900;
  border: 2px solid rgba(25, 51, 74, 0.25);
  background: #fff;
}
.countdown.urgent {
  border-color: #d94b42;
  color: #d94b42;
  background: #fbe3df;
  animation: countdown-blink 0.9s ease-in-out infinite;
}
@keyframes countdown-blink {
  50% { transform: scale(1.06); }
}
.disabled-reason {
  margin: 0;
  font-size: 11px;
  color: #b8332b;
}

.btn-primary {
  width: 100%;
  min-height: 46px;
  border: 2.5px solid #19334a;
  border-radius: 12px;
  background: #f2bb38;
  color: #19334a;
  font-size: 17px;
  font-weight: 900;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  cursor: pointer;
  box-shadow: 0 3px 0 #19334a;
  transition: transform 80ms ease;
  padding: 4px 12px;
}
.btn-primary:active:not(:disabled) {
  transform: translateY(2px);
  box-shadow: 0 2px 0 #19334a;
}
.btn-primary:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}
.btn-confirm {
  flex: 0 0 auto;
  min-height: 38px;
  background: #2872bf;
  color: #fff9e9;
  font-size: 15px;
}

.roll-area {
  flex: 1 1 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  justify-content: center;
}

.waiting-box {
  flex: 1 1 0;
  min-height: 44px;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  font-size: 13px;
  font-weight: 700;
  color: #41596e;
}

.forced-banner {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  gap: 5px;
  padding: 4px 8px;
  border-radius: 8px;
  background: #fff2cf;
  border: 2px solid #f2bb38;
  font-size: 11px;
  font-weight: 800;
  color: #7c5600;
  line-height: 1.25;
}
.move-area {
  flex: 1 1 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
  overflow: hidden;
}
.move-options {
  flex: 1 1 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
  overflow-y: auto;
}
.delta-row {
  flex: 0 0 auto;
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 5px;
}
.delta-btn {
  min-height: 28px;
  border-radius: 8px;
  border: 1.5px solid rgba(25, 51, 74, 0.3);
  background: #fff;
  color: #19334a;
  display: flex;
  flex-direction: row;
  align-items: baseline;
  justify-content: center;
  gap: 4px;
  cursor: pointer;
  padding: 2px 4px;
}
.delta-btn strong { font-size: 13px; line-height: 1.1; }
.delta-btn small { font-size: 9.5px; font-weight: 700; color: #41596e; white-space: nowrap; }
.delta-btn.active {
  background: #19334a;
  border-color: #19334a;
}
.delta-btn.active strong { color: #ffda68; }
.delta-btn.active small { color: #fff9e9; }
.delta-btn:disabled {
  opacity: 0.38;
  cursor: not-allowed;
}
.plane-cards {
  flex: 0 0 auto;
  display: flex;
  gap: 5px;
  overflow-x: auto;
  padding-bottom: 1px;
  scrollbar-width: thin;
}
.plane-card {
  flex: 1 1 0;
  min-width: 108px;
  min-height: 44px;
  border-radius: 9px;
  border: 2px solid rgba(25, 51, 74, 0.22);
  border-top: 3px solid var(--seat-color);
  background: #fff;
  padding: 3px 6px;
  text-align: left;
  cursor: pointer;
  color: #19334a;
}
.plane-card.selected {
  border-color: #19334a;
  background: #fff8e1;
  box-shadow: 0 0 0 2px #f2bb38;
}
.plane-card-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 4px;
  font-size: 13px;
}
.from-to { font-size: 10px; font-weight: 700; color: #41596e; white-space: nowrap; }
.plane-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 3px;
  margin-top: 4px;
}
.result-tag {
  font-size: 10px;
  font-weight: 800;
  padding: 1px 5px;
  border-radius: 5px;
  background: #dcf3ed;
  color: #0f6b5b;
  line-height: 1.4;
}
.result-tag.danger { background: #fbe3df; color: #b8332b; }
.empty-moves {
  margin: 0;
  font-size: 12px;
  text-align: center;
  color: #41596e;
}
</style>
