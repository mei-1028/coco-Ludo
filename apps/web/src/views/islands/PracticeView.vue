<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import type { IslandsState, PlaneId } from '@ludo/rules'
import { AppIcon, BaseModal, RulesHelpModal, SettingsModal } from '../../components/common'
import IslandsBoard from '../../components/islands/IslandsBoard.vue'
import IslandsPlayerStrip from '../../components/islands/IslandsPlayerStrip.vue'
import IslandsControls from '../../components/islands/IslandsControls.vue'
import IslandsSettlement from '../../components/islands/IslandsSettlement.vue'
import { useIslandsLocal } from '../../composables/useIslandsLocal'

const router = useRouter()
const helpOpen = ref(false)
const settingsOpen = ref(false)
const configOpen = ref(false)
const viewFinalBoard = ref(false)

const {
  mode,
  playerCount,
  humanSeat,
  state,
  flight,
  rolling,
  selectedDelta,
  selectedPlaneId,
  longestFlight,
  feed,
  tutorialStep,
  tutorialInfo,
  playersMap,
  legalMoves,
  isMyTurn,
  startTutorial,
  skipTutorial,
  startNewMatch,
  rollDice,
  selectDelta,
  selectPlane,
  confirmMove,
  destroy,
} = useIslandsLocal()

// useIslandsLocal 返回 readonly(state)，组件 Props 需要可变 IslandsState，运行时为同一响应式对象
const boardState = computed(() => flight.value?.plan.before ?? state.value as unknown as IslandsState)
const isFinished = computed(() => !flight.value && !tutorialStep.value && state.value.phase === 'finished')
const canInteract = computed(() => !flight.value && isMyTurn.value)
const selectedMove = computed(() => {
  if (!canInteract.value || state.value.phase !== 'awaiting-move') return null
  return (
    legalMoves.value.find(
      (m) =>
        m.delta === selectedDelta.value &&
        (m.planeId === selectedPlaneId.value || m.equivalentPlaneIds.includes(selectedPlaneId.value as PlaneId)),
    ) ?? null
  )
})

onMounted(() => {
  startNewMatch('express', 2)
})

onUnmounted(() => {
  destroy()
})

function changeSetup(nextMode?: 'express' | 'classic', nextCount?: 2 | 3 | 4) {
  startNewMatch(nextMode ?? mode.value, nextCount ?? playerCount.value)
  configOpen.value = false
  viewFinalBoard.value = false
}

function onStartTutorial() {
  startTutorial()
  configOpen.value = false
  viewFinalBoard.value = false
}

function onRematch() {
  viewFinalBoard.value = false
  startNewMatch(mode.value, playerCount.value)
}

function onExitToHome() {
  router.push('/')
}

function onSelectPlaneFromBoard(planeId: PlaneId) {
  selectPlane(planeId)
}
</script>

<template>
  <div class="practice-view">
    <header class="top-bar">
      <button type="button" class="btn-icon compact-icon" aria-label="返回首页" @click="router.push('/')">
        <AppIcon name="arrow-left" :size="18" />
      </button>
      <div class="title-wrap">
        <h1>单机试飞</h1>
        <span class="sub-badge">{{ mode === 'express' ? '借风快递' : '经典邮路' }} · {{ playerCount }}人</span>
      </div>
      <div class="top-actions">
        <button type="button" class="compact-btn" title="2 手风票教学" @click="onStartTutorial">教学</button>
        <button type="button" class="compact-btn" @click="configOpen = true">切换</button>
        <button type="button" class="btn-icon compact-icon" aria-label="重新开局" title="重新开局" @click="onRematch">
          <AppIcon name="refresh-cw" :size="17" />
        </button>
        <button type="button" class="btn-icon compact-icon" aria-label="规则帮助" @click="helpOpen = true">
          <AppIcon name="circle-help" :size="18" />
        </button>
        <button type="button" class="btn-icon compact-icon" aria-label="偏好设置" @click="settingsOpen = true">
          <AppIcon name="settings" :size="18" />
        </button>
      </div>
    </header>

    <IslandsPlayerStrip :state="boardState" :players="playersMap" :my-seat="humanSeat" />

    <section v-if="tutorialInfo" class="tutorial-card" aria-live="polite">
      <div class="tutorial-head">
        <strong>{{ tutorialInfo.title }}</strong>
        <button type="button" class="skip-btn" @click="skipTutorial">跳过教学</button>
      </div>
      <p>{{ tutorialInfo.instruction }}</p>
      <p class="tutorial-hint">{{ tutorialInfo.highlightHint }}</p>
    </section>

    <main class="board-area">
      <IslandsBoard
        :flight="flight"
        :state="boardState"
        :players="playersMap"
        :selected-move="selectedMove"
        :legal-moves="legalMoves"
        :interactive="canInteract"
        @select-plane="onSelectPlaneFromBoard"
      />
    </main>

    <IslandsControls
      :state="boardState"
      :players="playersMap"
      :my-seat="humanSeat"
      :is-my-turn="boardState.currentSeat === humanSeat"
      :flying="!!flight"
      :legal-moves="legalMoves"
      :selected-delta="selectedDelta"
      :selected-plane-id="selectedPlaneId"
      :rolling="rolling"
      :feed="feed"
      @roll="rollDice"
      @select-delta="selectDelta"
      @select-plane="selectPlane"
      @confirm-move="confirmMove()"
    />

    <IslandsSettlement
      v-if="isFinished && !viewFinalBoard"
      :state="boardState"
      :players="playersMap"
      :my-seat="humanSeat"
      :longest-flight="longestFlight"
      :can-rematch="true"
      :is-online="false"
      @rematch="onRematch"
      @exit="onExitToHome"
      @view-board="viewFinalBoard = true"
    />
    <div v-if="isFinished && viewFinalBoard" class="view-board-bar">
      <button type="button" class="btn-paper" @click="viewFinalBoard = false">查看结算单</button>
      <button type="button" class="btn-primary" @click="onRematch">再来一局</button>
    </div>

    <BaseModal v-model:open="configOpen" title="练习局设置" @close="configOpen = false">
      <div class="config-panel">
        <div class="config-group">
          <h3>邮路模式</h3>
          <div class="seg-row">
            <button type="button" class="seg-btn" :class="{ active: mode === 'express' }" @click="changeSetup('express')">借风快递</button>
            <button type="button" class="seg-btn" :class="{ active: mode === 'classic' }" @click="changeSetup('classic')">经典邮路</button>
          </div>
        </div>
        <div class="config-group">
          <h3>人数</h3>
          <div class="seg-row">
            <button
              v-for="n in ([2, 3, 4] as const)"
              :key="n"
              type="button"
              class="seg-btn"
              :class="{ active: playerCount === n }"
              @click="changeSetup(undefined, n)"
            >{{ n }} 人</button>
          </div>
        </div>
        <button type="button" class="btn-secondary tutorial-wide" @click="onStartTutorial">进入 2 手风票教学</button>
      </div>
    </BaseModal>

    <RulesHelpModal v-model:open="helpOpen" theme="islands" />
    <SettingsModal v-model:open="settingsOpen" />
  </div>
</template>

<style scoped>
.practice-view {
  height: 100dvh;
  max-height: 100dvh;
  overflow: hidden;
  padding: calc(4px + var(--safe-top)) 4px calc(6px + var(--safe-bottom));
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.top-bar {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  gap: 5px;
  padding: 0 2px;
}

.title-wrap {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  line-height: 1.15;
}

.title-wrap h1 {
  font-size: 14px;
  white-space: nowrap;
}

.sub-badge {
  font-size: 10px;
  color: var(--ink-soft);
  white-space: nowrap;
}

.top-actions {
  display: flex;
  align-items: center;
  gap: 4px;
}

.compact-icon {
  width: 34px;
  height: 34px;
  min-width: 34px;
  min-height: 34px;
}

.compact-btn {
  min-height: 32px;
  padding: 0 7px;
  border-radius: var(--radius-sm);
  background: var(--paper);
  border: 1.5px solid var(--ink-line-strong);
  font-size: 11px;
  font-weight: var(--weight-bold);
}

.tutorial-card {
  flex: 0 0 auto;
  background: var(--lemon-soft);
  border: 2px solid var(--ink);
  border-radius: var(--radius-sm);
  padding: 5px 8px;
  box-shadow: var(--shadow-sm);
}

.tutorial-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  margin-bottom: var(--space-1);
}

.tutorial-head strong {
  font-size: var(--text-sm);
  color: var(--lemon-ink);
}

.skip-btn {
  min-height: 32px;
  padding: 0 var(--space-2);
  font-size: var(--text-xs);
  font-weight: var(--weight-bold);
  border: 1.5px solid var(--ink-line-strong);
  border-radius: var(--radius-sm);
  background: var(--paper);
}

.tutorial-card p {
  font-size: var(--text-xs);
  color: var(--ink);
}

.tutorial-hint {
  margin-top: 2px;
  color: var(--ink-soft);
  font-weight: var(--weight-semibold);
}

.board-area {
  flex: 1 1 0;
  min-height: 0;
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
}

.config-panel {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
}

.config-group h3 {
  font-size: var(--text-sm);
  margin-bottom: var(--space-2);
}

.seg-row {
  display: flex;
  gap: var(--space-2);
}

.seg-btn {
  flex: 1;
  border: 2px solid var(--ink-line-strong);
  border-radius: var(--radius-md);
  background: var(--paper-warm);
  font-weight: var(--weight-bold);
}

.seg-btn.active {
  border-color: var(--lighthouse-ink);
  background: var(--lighthouse-soft);
  color: var(--lighthouse-ink);
}

.tutorial-wide {
  width: 100%;
}

.view-board-bar {
  display: flex;
  justify-content: center;
  gap: var(--space-3);
}
</style>
