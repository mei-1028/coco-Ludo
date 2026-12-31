<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { normalizeRoomCode } from '@ludo/protocol'
import { enabledSeatsForCount, SEAT_META, type IslandsState, type PlaneId, type Seat } from '@ludo/rules'
import { AppIcon, BaseModal, RulesHelpModal, SettingsModal } from '../../components/common'
import IslandsBoard from '../../components/islands/IslandsBoard.vue'
import IslandsPlayerStrip from '../../components/islands/IslandsPlayerStrip.vue'
import IslandsControls from '../../components/islands/IslandsControls.vue'
import IslandsSettlement from '../../components/islands/IslandsSettlement.vue'
import { useIslandsOnline } from '../../composables/useIslandsOnline'
import { usePreferences } from '../../composables/usePreferences'
import { useToast } from '../../composables/useToast'

const route = useRoute()
const router = useRouter()
const prefs = usePreferences()
const toast = useToast()

const paramCode = typeof route.params.code === 'string' ? route.params.code : String(route.params.code ?? '')
const roomCodeParam = normalizeRoomCode(paramCode)

const {
  roomCode,
  stage,
  errorText,
  preview,
  room,
  game,
  flight,
  mySeat,
  wsState,
  kickedReason,
  remainingSeconds,
  submitting,
  rolling,
  selectedDelta,
  selectedPlaneId,
  longestFlight,
  feed,
  playersMap,
  isHost,
  canRematch,
  myReady,
  legalMoves,
  isMyTurn,
  mode,
  init,
  confirmJoin,
  toggleReady,
  addBot,
  removeBot,
  startMatch,
  rollDice,
  selectDelta,
  selectPlane,
  confirmMove,
  requestRematch,
  leaveRoom,
  destroy,
} = useIslandsOnline(roomCodeParam || paramCode)

const nicknameInput = ref(prefs.nickname.value)
const helpOpen = ref(false)
const settingsOpen = ref(false)
const leaveConfirmOpen = ref(false)
const viewFinalBoard = ref(false)
const inviteInputRef = ref<HTMLInputElement | null>(null)

const statusLabels: Record<string, string> = {
  waiting: '候机中',
  playing: '航班进行中',
  finished: '已完赛',
  aborted: '已中止',
  closed: '已关闭',
}

const wsLabel = computed(() => {
  if (wsState.value === 'open') return '连接正常'
  if (wsState.value === 'reconnecting' || wsState.value === 'connecting') return '正在重连…'
  if (wsState.value === 'closed') return '连接已断开'
  return wsState.value
})

const wsIsOnline = computed(() => wsState.value === 'open')
const selectedMove = computed(() => {
  if (flight.value || stage.value !== 'playing' || !isMyTurn.value || game.value?.phase !== 'awaiting-move') return null
  return (
    legalMoves.value.find(
      (m) =>
        m.delta === selectedDelta.value &&
        (m.planeId === selectedPlaneId.value || m.equivalentPlaneIds.includes(selectedPlaneId.value as PlaneId)),
    ) ?? null
  )
})
interface SeatCard {
  seat: Seat
  occupied: boolean
  isBot: boolean
  isHost: boolean
  ready: boolean
  connected: boolean
  nickname: string
  islandName: string
  colorHex: string
}

const boardGame = computed(() => flight.value?.plan.before ?? game.value as unknown as IslandsState)

const seatCards = computed<SeatCard[]>(() => {
  const maxP = room.value?.maxPlayers ?? preview.value?.maxPlayers ?? 4
  const activeOrder: Seat[] = enabledSeatsForCount(maxP)
  const seatList = room.value?.seats ?? []
  return activeOrder.map((seat) => {
    const info = playersMap.value[seat]
    const rawSeat = seatList.find((s) => s.seat === seat)
    const occupied = rawSeat
      ? (rawSeat.occupied ?? true) || Boolean(rawSeat.nickname) || Boolean(rawSeat.isBot)
      : Boolean(info.isHuman || info.isBot) && seat !== 'D' && (maxP >= 4 || seat === 'A' || seat === 'B' || seat === 'C')
    const actualOccupied = rawSeat ? occupied : Boolean(info.isHuman || info.isBot)
    return {
      seat,
      occupied: actualOccupied,
      isBot: actualOccupied ? Boolean(rawSeat?.isBot ?? info.isBot) : false,
      isHost: actualOccupied ? Boolean(rawSeat?.isHost ?? info.isHost) : false,
      ready: Boolean(rawSeat?.ready ?? info.ready),
      connected: rawSeat?.connected ?? info.connected,
      nickname: rawSeat?.nickname || (actualOccupied ? info.nickname : ''),
      islandName: SEAT_META[seat].islandName,
      colorHex: SEAT_META[seat].colorHex,
    }
  })
})

const occupiedCount = computed(() => seatCards.value.filter((s) => s.occupied).length)
const maxPlayers = computed(() => room.value?.maxPlayers ?? 4)
const allReady = computed(() => {
  const occupied = seatCards.value.filter((s) => s.occupied)
  return occupied.length > 0 && occupied.every((s) => s.isHost || s.ready || s.isBot)
})
const canStart = computed(() => isHost.value && occupiedCount.value >= 2 && occupiedCount.value >= maxPlayers.value && allReady.value)

const previewCanJoin = computed(() => {
  if (!preview.value) return false
  return preview.value.status === 'waiting' && preview.value.playerCount < preview.value.maxPlayers
})

const inviteUrl = computed(() => {
  if (typeof window === 'undefined') return `/r/${roomCode}`
  return `${window.location.origin}/r/${roomCode}`
})

onMounted(() => {
  init()
})

onUnmounted(() => {
  destroy()
})

async function onJoin() {
  await confirmJoin(nicknameInput.value)
}

async function copyInvite() {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(inviteUrl.value)
      toast.success('邀请链接已复制')
      return
    }
  } catch {
    // fall through to select fallback
  }
  const input = inviteInputRef.value
  if (input) {
    input.focus()
    input.select()
    try {
      const ok = document.execCommand('copy')
      toast[ok ? 'success' : 'info'](ok ? '邀请链接已复制' : '已全选链接，请长按或 Ctrl+C 复制')
    } catch {
      toast.info('已全选链接，请手动复制')
    }
  }
}

function confirmLeave() {
  leaveConfirmOpen.value = false
  leaveRoom()
  router.push('/')
}

function onSelectPlaneBoard(planeId: PlaneId) {
  selectPlane(planeId)
}
</script>

<template>
  <div class="room-view">
    <!-- 加载 -->
    <div v-if="stage === 'loading'" class="center-screen">
      <div class="stamp-card status-card">
        <div class="spinner" aria-hidden="true"></div>
        <h1>正在查询航班…</h1>
        <p class="mono">房号 {{ roomCode }}</p>
      </div>
    </div>

    <!-- 错误 -->
    <div v-else-if="stage === 'error'" class="center-screen">
      <div class="stamp-card status-card">
        <AppIcon name="triangle-alert" :size="40" class="err-icon" />
        <h1>无法进入房间</h1>
        <p class="error-desc">{{ errorText || '房间已满、已过期或不存在' }}</p>
        <button type="button" class="btn-primary wide-btn" @click="router.push('/')">返回首页</button>
      </div>
    </div>

    <!-- 邀请预览（未占座） -->
    <div v-else-if="stage === 'preview' && preview" class="center-screen">
      <div class="stamp-card preview-card">
        <span class="stamp-tag">INVITATION</span>
        <h1>好友邀你同飞</h1>
        <p class="mono room-code-big">{{ preview.roomCode }}</p>

        <dl class="info-list">
          <div><dt>房主</dt><dd>{{ preview.hostName }}</dd></div>
          <div><dt>模式</dt><dd>{{ preview.mode === 'express' ? '借风快递（2 架/人）' : '经典邮路（4 架/人）' }}</dd></div>
          <div><dt>人数</dt><dd>{{ preview.playerCount }} / {{ preview.maxPlayers }}</dd></div>
          <div><dt>状态</dt><dd>{{ statusLabels[preview.status] ?? preview.status }}</dd></div>
        </dl>

        <template v-if="previewCanJoin">
          <label class="field-label" for="join-nickname">你的呼号</label>
          <input
            id="join-nickname"
            v-model="nicknameInput"
            class="text-input"
            type="text"
            maxlength="12"
            placeholder="1～12 个字符"
          />
          <button type="button" class="btn-primary wide-btn" :disabled="submitting" @click="onJoin">
            {{ submitting ? '正在登机…' : '加入房间' }}
          </button>
        </template>
        <p v-else class="cannot-join" role="status">
          {{ preview.status !== 'waiting' ? '该房间航班已经起飞或结束，暂时不能加入。' : '房间席位已满，暂时不能加入。' }}
        </p>

        <button type="button" class="btn-ghost wide-btn" @click="router.push('/')">返回首页</button>
      </div>
    </div>

    <!-- 候机厅 -->
    <div v-else-if="stage === 'waiting'" class="lobby-screen">
      <header class="top-bar">
        <h1>候机厅</h1>
        <span class="mode-chip">{{ mode === 'express' ? '借风快递' : '经典邮路' }} · {{ maxPlayers }}人</span>
      </header>

      <section class="stamp-card code-card">
        <p class="code-label">把 6 位房号告诉好友</p>
        <p class="room-code display-code">{{ roomCode }}</p>
        <button type="button" class="btn-secondary copy-btn" @click="copyInvite">
          <AppIcon name="copy" :size="18" />
          复制邀请链接
        </button>
        <input
          ref="inviteInputRef"
          class="invite-fallback mono"
          type="text"
          readonly
          :value="inviteUrl"
          aria-label="邀请链接（可全选复制）"
          @focus="(e) => (e.target as HTMLInputElement).select()"
        />
      </section>

      <section class="seat-list" aria-label="席位列表">
        <div
          v-for="s in seatCards"
          :key="s.seat"
          class="seat-card"
          :class="{ empty: !s.occupied }"
        >
          <span class="seat-dot" :style="{ backgroundColor: s.colorHex }"></span>
          <div class="seat-info">
            <strong>{{ s.occupied ? s.nickname : `${s.islandName}（空位）` }}</strong>
            <span class="seat-sub">
              <template v-if="!s.occupied">等待飞行员加入</template>
              <template v-else>
                {{ s.seat }} 座 · {{ s.isBot ? '电脑' : '真人' }}{{ s.isHost ? ' · 房主' : '' }}{{ !s.isBot && s.ready && !s.isHost ? ' · 已准备' : '' }}
              </template>
            </span>
          </div>

          <template v-if="isHost">
            <button
              v-if="s.isBot"
              type="button"
              class="seat-btn"
              @click="removeBot(s.seat)"
            >移除电脑</button>
            <button
              v-else-if="!s.occupied"
              type="button"
              class="seat-btn primary"
              @click="addBot(s.seat)"
            >加电脑</button>
          </template>
        </div>
      </section>

      <div class="lobby-actions">
        <button
          v-if="!isHost"
          type="button"
          class="btn-secondary wide-btn"
          @click="toggleReady"
        >
          {{ myReady ? '取消准备' : '准备' }}
        </button>
        <button
          v-else
          type="button"
          class="btn-primary wide-btn"
          :disabled="!canStart"
          @click="startMatch"
        >
          {{ canStart ? '开始航班' : `等待满员与就绪（${occupiedCount}/${maxPlayers}）` }}
        </button>
        <button type="button" class="btn-ghost wide-btn" @click="leaveConfirmOpen = true">离开房间</button>
      </div>
    </div>

    <!-- 对局 / 完赛 -->
    <div v-else class="game-screen">
      <header class="game-top-bar">
        <div class="room-pill">
          <span class="pill-label">房号</span>
          <strong class="mono">{{ roomCode }}</strong>
        </div>
        <div class="ws-pill" :class="{ offline: !wsIsOnline }" role="status">
          <span class="ws-dot"></span>{{ wsLabel }}
        </div>
        <button type="button" class="btn-icon compact-icon" aria-label="规则帮助" @click="helpOpen = true">
          <AppIcon name="circle-help" :size="18" />
        </button>
        <button type="button" class="btn-icon compact-icon" aria-label="偏好设置" @click="settingsOpen = true">
          <AppIcon name="settings" :size="18" />
        </button>
        <button type="button" class="btn-icon compact-icon leave-top-btn" aria-label="离开房间" title="离开房间" @click="leaveConfirmOpen = true">
          <AppIcon name="log-out" :size="18" />
        </button>
      </header>

      <div v-if="!wsIsOnline" class="reconnect-banner">网络连接不稳定，正在自动重连并同步棋局…</div>


      <template v-if="game">
        <IslandsPlayerStrip
          :state="boardGame"
          :players="playersMap"
          :my-seat="mySeat ?? undefined"
        />

        <main class="board-wrap">
          <IslandsBoard
            :flight="flight"
            :state="boardGame"
            :players="playersMap"
            :selected-move="selectedMove"
            :legal-moves="legalMoves"
            :interactive="!flight && stage === 'playing' && isMyTurn"
            @select-plane="onSelectPlaneBoard"
          />
        </main>

        <IslandsControls
          v-if="flight || stage === 'playing' || viewFinalBoard"
          :flying="!!flight"
          :state="boardGame"
          :players="playersMap"
          :my-seat="mySeat ?? undefined"
          :is-my-turn="!flight && stage === 'playing' && isMyTurn"
          :legal-moves="legalMoves"
          :selected-delta="selectedDelta"
          :selected-plane-id="selectedPlaneId"
          :rolling="rolling"
          :submitting="submitting"
          :remaining-seconds="remainingSeconds ?? undefined"
          :feed="feed"
          :disabled-reason="wsIsOnline ? undefined : '网络重连中，请稍候'"
          @roll="rollDice"
          @select-delta="selectDelta"
          @select-plane="selectPlane"
          @confirm-move="confirmMove()"
        />
      </template>

      <div v-if="!flight && stage === 'finished' && viewFinalBoard" class="view-board-bar">
        <button type="button" class="btn-paper" @click="viewFinalBoard = false">查看结算单</button>
        <button v-if="canRematch" type="button" class="btn-primary" @click="viewFinalBoard = false; requestRematch()">原班再来一局</button>
      </div>

      <IslandsSettlement
        v-if="!flight && stage === 'finished' && game && !viewFinalBoard"
        :state="boardGame"
        :players="playersMap"
        :my-seat="mySeat ?? undefined"
        :longest-flight="longestFlight"
        :can-rematch="canRematch"
        :is-online="true"
        @rematch="requestRematch"
        @exit="confirmLeave"
        @view-board="viewFinalBoard = true"
      />
      <p v-if="!flight && stage === 'finished' && !canRematch && !viewFinalBoard" class="rematch-hint">等待房主发起「原班再来一局」…</p>
    </div>

    <!-- 其他标签踢下线遮罩 -->
    <div v-if="kickedReason" class="kicked-overlay" role="alertdialog" aria-modal="true" aria-label="已在其他页面继续">
      <div class="stamp-card kicked-card">
        <AppIcon name="plane" :size="40" />
        <h2>已在其他页面继续</h2>
        <p>{{ kickedReason || '该房间已在另一个标签页接管，本页面已停止同步。' }}</p>
        <button type="button" class="btn-primary wide-btn" @click="router.push('/')">返回首页</button>
      </div>
    </div>

    <!-- 离开二次确认 -->
    <BaseModal :open="leaveConfirmOpen" title="确认离开房间？" :closable="true" @update:open="leaveConfirmOpen = $event" @close="leaveConfirmOpen = false">
      <div class="leave-dialog">
        <p>离开后由电脑接手，本局不能重新入座。确定要离开当前航班吗？</p>
        <div class="dialog-actions">
          <button type="button" class="btn-ghost" @click="leaveConfirmOpen = false">再想想</button>
          <button type="button" class="btn-primary" @click="confirmLeave">确认离开</button>
        </div>
      </div>
    </BaseModal>

    <RulesHelpModal v-model:open="helpOpen" theme="islands" />
    <SettingsModal v-model:open="settingsOpen" />
  </div>
</template>

<style scoped>
.room-view {
  min-height: 100dvh;
  position: relative;
}

.game-screen {
  height: 100dvh;
  max-height: 100dvh;
  overflow: hidden;
  padding: calc(4px + var(--safe-top)) 4px calc(6px + var(--safe-bottom));
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.compact-icon {
  width: 34px;
  height: 34px;
  min-width: 34px;
  min-height: 34px;
}

.center-screen {
  min-height: 90dvh;
  padding: calc(var(--space-6) + var(--safe-top)) var(--space-4) var(--space-6);
  display: flex;
  align-items: center;
  justify-content: center;
}

.status-card,
.preview-card,
.kicked-card {
  width: 100%;
  max-width: 390px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--space-3);
  text-align: center;
  padding: var(--space-6) var(--space-5);
}

.status-card h1,
.preview-card h1,
.kicked-card h2 {
  font-size: var(--text-xl);
}

.err-icon {
  color: var(--color-danger);
}

.error-desc,
.kicked-card p {
  font-size: var(--text-sm);
  color: var(--ink-soft);
}

.spinner {
  width: 36px;
  height: 36px;
  border-radius: 50%;
  border: 4px solid var(--ink-line);
  border-top-color: var(--coral-ink);
  animation: spin 0.9s linear infinite;
}

@keyframes spin {
  to { transform: rotate(360deg); }
}

.stamp-tag {
  font-family: var(--font-mono);
  font-size: 11px;
  font-weight: 800;
  letter-spacing: 0.12em;
  color: var(--stamp-red);
  border: 2px solid var(--stamp-red);
  border-radius: var(--radius-xs);
  padding: 2px 8px;
}

.room-code-big {
  font-size: var(--text-3xl);
  font-weight: 800;
  letter-spacing: 0.2em;
  color: var(--lighthouse-ink);
}

.info-list {
  width: 100%;
  background: var(--paper-warm);
  border-radius: var(--radius-md);
  padding: var(--space-3);
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  margin: 0;
}

.info-list div {
  display: flex;
  justify-content: space-between;
  font-size: var(--text-sm);
}

.info-list dt {
  color: var(--ink-soft);
}

.info-list dd {
  margin: 0;
  font-weight: var(--weight-semibold);
}

.field-label {
  width: 100%;
  text-align: left;
  font-size: var(--text-sm);
  font-weight: var(--weight-semibold);
}

.text-input {
  width: 100%;
  min-height: 48px;
  padding: 0 var(--space-3);
  background: #fff;
  border: 2px solid var(--ink);
  border-radius: var(--radius-md);
}

.cannot-join {
  font-size: var(--text-sm);
  color: var(--color-danger);
  font-weight: var(--weight-semibold);
}

.wide-btn {
  width: 100%;
}

.lobby-screen {
  padding: calc(var(--space-3) + var(--safe-top)) var(--space-3) var(--space-4);
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}

.top-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.top-bar h1 {
  font-size: var(--text-xl);
}

.mode-chip {
  font-size: var(--text-xs);
  font-weight: var(--weight-bold);
  background: var(--paper);
  padding: 4px 10px;
  border-radius: var(--radius-pill);
  border: 1.5px solid var(--ink-line-strong);
}

.code-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--space-2);
}

.code-label {
  font-size: var(--text-xs);
  color: var(--ink-soft);
}

.display-code {
  font-size: 2.5rem;
  font-weight: 800;
  letter-spacing: 0.22em;
  color: var(--ink);
}

.copy-btn {
  min-height: 44px;
}

.invite-fallback {
  width: 100%;
  min-height: 34px;
  font-size: 11px;
  padding: 0 var(--space-2);
  border: 1px solid var(--ink-line);
  border-radius: var(--radius-sm);
  background: var(--paper-warm);
  color: var(--ink-soft);
  text-align: center;
}

.seat-list {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}

.seat-card {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  background: var(--paper);
  border: 1.5px solid var(--ink-line-strong);
  border-radius: var(--radius-md);
  padding: var(--space-2) var(--space-3);
}

.seat-card.empty {
  background: var(--paper-warm);
  border-style: dashed;
}

.seat-dot {
  width: 14px;
  height: 14px;
  border-radius: 50%;
  border: 2px solid var(--ink);
  flex-shrink: 0;
}

.seat-info {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
}

.seat-info strong {
  font-size: var(--text-md);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.seat-sub {
  font-size: var(--text-xs);
  color: var(--ink-soft);
}

.seat-btn {
  min-height: 36px;
  min-width: auto;
  padding: 0 var(--space-2);
  font-size: var(--text-xs);
  font-weight: var(--weight-bold);
  border-radius: var(--radius-sm);
  border: 1.5px solid var(--ink);
  background: var(--paper-warm);
}

.seat-btn.primary {
  background: var(--lighthouse-ink);
  color: #fff;
}

.lobby-actions {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  margin-top: var(--space-2);
}

.game-top-bar {
  flex: 0 0 auto;
  position: relative;
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 0 2px;
}

.game-top-bar .room-pill {
  margin-right: auto;
}

.room-pill {
  display: flex;
  align-items: baseline;
  gap: 5px;
  background: var(--paper);
  border: 1.5px solid var(--ink-line-strong);
  border-radius: var(--radius-pill);
  padding: 4px 9px;
}

.pill-label {
  font-size: 10px;
  color: var(--ink-soft);
}

.room-pill strong {
  font-size: var(--text-sm);
  letter-spacing: 0.08em;
}

.ws-pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 10px;
  color: var(--pine-ink);
  background: var(--pine-soft);
  padding: 4px 8px;
  border-radius: var(--radius-pill);
}

.ws-pill.offline {
  color: var(--color-warning);
  background: var(--lemon-soft);
}

.ws-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: currentColor;
}

.reconnect-banner {
  font-size: var(--text-xs);
  padding: 6px var(--space-3);
  background: var(--lemon-soft);
  border: 1px solid var(--color-warning);
  border-radius: var(--radius-sm);
  color: var(--ink);
}

.menu-dropdown {
  position: absolute;
  top: calc(var(--space-3) + var(--safe-top) + 46px);
  right: var(--space-3);
  z-index: var(--z-sticky);
  background: var(--paper);
  border: 2px solid var(--ink);
  border-radius: var(--radius-md);
  box-shadow: var(--shadow-float);
  overflow: hidden;
  min-width: 150px;
  display: flex;
  flex-direction: column;
}

.menu-dropdown button {
  justify-content: flex-start;
  border-radius: 0;
  padding: var(--space-2) var(--space-4);
  font-size: var(--text-sm);
  border-bottom: 1px solid var(--ink-line);
}

.menu-dropdown button.danger {
  color: var(--color-danger);
}

.board-wrap {
  flex: 1 1 0;
  min-height: 0;
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
}

.view-board-bar {
  display: flex;
  justify-content: center;
  gap: var(--space-3);
  flex-wrap: wrap;
}

.rematch-hint {
  text-align: center;
  font-size: var(--text-xs);
  color: var(--ink-soft);
}

.kicked-overlay {
  position: fixed;
  inset: 0;
  z-index: var(--z-modal-backdrop);
  background: var(--color-overlay);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: var(--space-5);
}

.leave-dialog p {
  font-size: var(--text-base);
  color: var(--ink);
  margin-bottom: var(--space-4);
}

.dialog-actions {
  display: flex;
  justify-content: flex-end;
  gap: var(--space-2);
}
</style>
