import { computed, readonly, ref } from 'vue'
import type { IslandsEvent, IslandsMode, IslandsState, LegalMove, PlaneId, Seat } from '@ludo/rules'
import {
  applyIslandsEmptyRoll,
  applyIslandsMove,
  applyIslandsRoll,
  chooseIslandsAiMove,
  createIslandsGame,
  getLegalMoves,
  SEAT_META,
} from '@ludo/rules'
import { useIslandsAnimator } from './useIslandsAnimator'
import { usePreferences } from './usePreferences'
import { useToast } from './useToast'

export interface IslandsFeedItem {
  id: number
  text: string
  seat?: Seat
}

export interface IslandsPlayerView {
  seat: Seat
  nickname: string
  isBot: boolean
  isHuman: boolean
  connected: boolean
  takeover: boolean
  ready: boolean
  isHost: boolean
}

export interface TutorialStepInfo {
  step: 1 | 2
  title: string
  instruction: string
  highlightHint: string
}

export function formatIslandsEvents(events: IslandsEvent[], players: Record<Seat, IslandsPlayerView>): string[] {
  const lines: string[] = []
  for (const ev of events) {
    if (ev.type === 'moved') {
      const name = players[ev.seat]?.nickname ?? SEAT_META[ev.seat].squadronName
      const planeNum = ev.planeId.split('-')[1] ?? '1'
      const parts: string[] = [`${name} ${planeNum}号机`]
      if (ev.from === -1) parts.push('起飞至起点')
      else if (ev.flyoverType === 'cross-sea') parts.push('跨海飞跃 +12')
      else if (ev.flyoverType === 'stop-at-entry') parts.push('跳色停在入口（不连飞）')
      else if (ev.flyoverType === 'jump') parts.push('同色跳跃 +4')
      else if (ev.bounced) parts.push(`到达回弹 ${ev.preview.bounceCells} 格`)
      else parts.push(`前进 ${ev.preview.progressGain} 格`)
      if (ev.ticketsSpent > 0) parts.push('（用1票）')
      lines.push(parts.join(' '))
    } else if (ev.type === 'captured') {
      const total = ev.victims.length
      lines.push(`撞回 ${total} 架敌机！被撞邮队获补偿风票`)
    } else if (ev.type === 'delivered') {
      const name = players[ev.seat]?.nickname ?? SEAT_META[ev.seat].squadronName
      lines.push(`${name} 送达第 ${ev.deliveredCount} 架${ev.ticketGain > 0 ? ' · 首架补1票' : ''}`)
    } else if (ev.type === 'emptyRoll') {
      const name = players[ev.seat]?.nickname ?? SEAT_META[ev.seat].squadronName
      lines.push(`${name} 本投无路可走${ev.freeTakeoffNext ? '（下投保底免费起飞）' : `（连空 ${ev.emptyStreak}/2）`}`)
    } else if (ev.type === 'bonusRoll') {
      const name = players[ev.seat]?.nickname ?? SEAT_META[ev.seat].squadronName
      lines.push(`${name} 原骰 6，再投一次！`)
    } else if (ev.type === 'finished') {
      const name = players[ev.winner]?.nickname ?? SEAT_META[ev.winner].squadronName
      lines.push(`邮戳落章！${name} 率先送达全部邮机获胜！`)
    }
  }
  return lines
}

function buildTutorialState(step: 1 | 2): IslandsState {
  const s = createIslandsGame({ mode: 'express', playerCount: 2, gameId: `tutorial-${step}`, startSeat: 'A' })
  s.teams.A.tickets = 1
  s.teams.C.tickets = 1
  if (step === 1) {
    // 教学第一手：A1 在 p15，原骰 4，预览原路线到 19 vs 花票 +1 到 20 跨海到 32
    const a1 = s.planes.find((p) => p.id === 'A-1')
    const a2 = s.planes.find((p) => p.id === 'A-2')
    if (a1) a1.progress = 15
    if (a2) a2.progress = -1
    return applyIslandsRoll(s, 4) as IslandsState
  }
  // 教学第二手：A1 已送达，A2 在 p53，原骰 5，展示回弹与减一精准进站
  const a1 = s.planes.find((p) => p.id === 'A-1')
  const a2 = s.planes.find((p) => p.id === 'A-2')
  if (a1) a1.progress = 57
  if (a2) a2.progress = 53
  s.teams.A.deliveredCount = 1
  return applyIslandsRoll(s, 5) as IslandsState
}

const TUTORIAL_INFO: Record<1 | 2, TutorialStepInfo> = {
  1: {
    step: 1,
    title: '教学演示 1/2 · 借风跨海',
    instruction: '原骰为 4：直接走会停在 19 格；点击「+1」消耗 1 张风票，即可踩中跨海入口一口气飞到 32 格！',
    highlightHint: '先点「+1」预览虚线航线，再点确认飞行',
  },
  2: {
    step: 2,
    title: '教学演示 2/2 · 精准进站',
    instruction: '2 号机距邮局仅 4 格，原骰为 5 会超格回弹；点「-1」花 1 张风票正好停在 57 盖章获胜！',
    highlightHint: '对比原点数与「-1」的落点影子',
  },
}

export function useIslandsLocal() {
  const prefs = usePreferences()
  const toast = useToast()
  const animator = useIslandsAnimator()

  const mode = ref<IslandsMode>('express')
  const playerCount = ref<2 | 3 | 4>(2)
  const humanSeat = ref<Seat>('A')
  const state = ref<IslandsState>(createIslandsGame({ mode: 'express', playerCount: 2, startSeat: 'A' }))
  const rolling = ref(false)
  const selectedDelta = ref<-1 | 0 | 1>(0)
  const selectedPlaneId = ref<PlaneId | null>(null)
  const longestFlight = ref(0)
  const feed = ref<IslandsFeedItem[]>([])
  const tutorialStep = ref<0 | 1 | 2>(0)

  let feedSeq = 0
  let aiTimer: ReturnType<typeof setTimeout> | null = null
  let rollTimer: ReturnType<typeof setTimeout> | null = null

  function clearTimers() {
    if (aiTimer) {
      clearTimeout(aiTimer)
      aiTimer = null
    }
    if (rollTimer) {
      clearTimeout(rollTimer)
      rollTimer = null
    }
  }

  function pushFeed(text: string, seat?: Seat) {
    feedSeq += 1
    feed.value = [{ id: feedSeq, text, ...(seat ? { seat } : {}) }, ...feed.value].slice(0, 20)
  }

  const playersMap = computed<Record<Seat, IslandsPlayerView>>(() => {
    const active = state.value.activeSeats
    const myName = prefs.nickname.value.trim() || '我'
    const map = {} as Record<Seat, IslandsPlayerView>
    for (const seat of ['A', 'B', 'C', 'D'] as const) {
      const isHuman = seat === humanSeat.value
      const activeSeat = active.includes(seat)
      map[seat] = {
        seat,
        nickname: isHuman ? myName : activeSeat ? `${SEAT_META[seat].callsign}电脑` : '空岛',
        isBot: activeSeat && !isHuman,
        isHuman,
        connected: activeSeat,
        takeover: false,
        ready: true,
        isHost: isHuman,
      }
    }
    return map
  })

  const legalMoves = computed<LegalMove[]>(() => {
    const shown = animator.flight.value?.plan.before ?? state.value
    return shown.phase === 'awaiting-move' ? getLegalMoves(shown) : []
  })

  const isMyTurn = computed(() => !animator.flight.value && state.value.currentSeat === humanSeat.value && state.value.phase !== 'finished')

  const tutorialInfo = computed<TutorialStepInfo | null>(() =>
    tutorialStep.value === 0 ? null : TUTORIAL_INFO[tutorialStep.value],
  )

  function syncSelectionForTurn() {
    const moves = getLegalMoves(state.value)
    if (moves.length === 0) {
      selectedDelta.value = 0
      selectedPlaneId.value = null
      return
    }
    const zeroMoves = moves.filter((m) => m.delta === 0)
    if (zeroMoves.length > 0) {
      selectedDelta.value = 0
      selectedPlaneId.value = zeroMoves.length === 1 ? zeroMoves[0]!.planeId : zeroMoves[0]!.planeId
    } else {
      const first = moves[0]!
      selectedDelta.value = first.delta as -1 | 0 | 1
      selectedPlaneId.value = first.planeId
    }
  }

  function startTutorial() {
    resetPlayback()
    mode.value = 'express'
    playerCount.value = 2
    humanSeat.value = 'A'
    tutorialStep.value = 1
    state.value = buildTutorialState(1)
    longestFlight.value = 0
    feed.value = []
    pushFeed('教学演示 1/2：试试点「+1」体验风票跨海！', 'A')
    syncSelectionForTurn()
  }

  function skipTutorial() {
    tutorialStep.value = 0
    startNewMatch(mode.value, playerCount.value)
  }

  function startNewMatch(nextMode: IslandsMode = mode.value, nextCount: 2 | 3 | 4 = playerCount.value) {
    resetPlayback()
    tutorialStep.value = 0
    mode.value = nextMode
    playerCount.value = nextCount
    const tempGame = createIslandsGame({ mode: nextMode, playerCount: nextCount })
    const startSeat = tempGame.activeSeats[Math.floor(Math.random() * tempGame.activeSeats.length)] ?? 'A'
    humanSeat.value = 'A'
    state.value = createIslandsGame({
      mode: nextMode,
      playerCount: nextCount,
      gameId: `practice-${Date.now().toString(36)}`,
      startSeat,
    })
    longestFlight.value = 0
    feed.value = []
    selectedDelta.value = 0
    selectedPlaneId.value = null
    pushFeed(`练习局开始（${nextMode === 'express' ? '借风快递' : '经典邮路'} · ${nextCount}人），${playersMap.value[startSeat].nickname} 先手`)
    scheduleAiIfNeeded()
  }

  function recordEvents(events: IslandsEvent[]) {
    for (const ev of events) {
      if (ev.type === 'moved' && ev.preview.progressGain > longestFlight.value) {
        longestFlight.value = ev.preview.progressGain
      }
    }
    const lines = formatIslandsEvents(events, playersMap.value)
    for (const line of lines) pushFeed(line)
  }

  function rollDice() {
    if (!isMyTurn.value || state.value.phase !== 'awaiting-roll' || rolling.value || tutorialStep.value !== 0) return
    rolling.value = true
    const r = prefs.nickname.value.trim() === '至尊飞机王' ? 6 : 1 + Math.floor(Math.random() * 6)
    const delay = prefs.reducedMotion.value ? 60 : 280
    rollTimer = setTimeout(() => {
      rolling.value = false
      const rolledRes = applyIslandsRoll(state.value, r, { withEvents: true }) as { state: IslandsState; events: IslandsEvent[] }
      state.value = rolledRes.state
      const moves = getLegalMoves(state.value)
      if (moves.length === 0) {
        const skipped = applyIslandsEmptyRoll(state.value, { withEvents: true })
        state.value = skipped.state
        recordEvents(skipped.events)
        scheduleAiIfNeeded()
        return
      }
      syncSelectionForTurn()
      // 唯一免费路线自动走设置
      if (prefs.autoMoveOnlyFree.value && moves.length === 1 && moves[0]!.ticketCost === 0) {
        confirmMove(moves[0]!)
      }
    }, delay)
  }

  function selectDelta(delta: -1 | 0 | 1) {
    selectedDelta.value = delta
    const pool = legalMoves.value.filter((m) => m.delta === delta)
    if (!pool.some((m) => m.planeId === selectedPlaneId.value || m.equivalentPlaneIds.includes(selectedPlaneId.value as PlaneId))) {
      selectedPlaneId.value = pool[0]?.planeId ?? null
    }
  }

  function selectPlane(planeId: PlaneId) {
    const exact = legalMoves.value.find(
      (m) => m.delta === selectedDelta.value && (m.planeId === planeId || m.equivalentPlaneIds.includes(planeId)),
    )
    if (exact) {
      selectedPlaneId.value = exact.planeId
      return
    }
    const anyMove = legalMoves.value.find((m) => m.planeId === planeId || m.equivalentPlaneIds.includes(planeId))
    if (anyMove) {
      selectedDelta.value = anyMove.delta as -1 | 0 | 1
      selectedPlaneId.value = anyMove.planeId
    }
  }

  function confirmMove(explicitMove?: LegalMove) {
    if (!isMyTurn.value || state.value.phase !== 'awaiting-move') return
    const move =
      explicitMove ??
      legalMoves.value.find(
        (m) =>
          m.delta === selectedDelta.value &&
          (m.planeId === selectedPlaneId.value || m.equivalentPlaneIds.includes(selectedPlaneId.value as PlaneId)),
      )
    if (!move) {
      toast.error('请先选择一架可起飞或可移动的飞机')
      return
    }

    fly(state.value, move)
  }

  function fly(before: IslandsState, move: LegalMove) {
    const res = applyIslandsMove(before, move, { withEvents: true })
    state.value = res.state
    animator.enqueue(before, res.state, res.events, () => {
      recordEvents(res.events)
      selectedPlaneId.value = null
      selectedDelta.value = 0
      if (tutorialStep.value === 1) {
        toast.success(move.delta === 1 ? '漂亮！借风跨海一口气飞出 17 格！' : '演示 1 完成，接下来看看精准进站！')
        aiTimer = setTimeout(() => {
          tutorialStep.value = 2
          state.value = buildTutorialState(2)
          pushFeed('教学演示 2/2：用「-1」精准进站盖章！', 'A')
          syncSelectionForTurn()
        }, 900)
      } else if (tutorialStep.value === 2) {
        toast.success('教学完成！马上开始正式练习局')
        aiTimer = setTimeout(() => startNewMatch(mode.value, playerCount.value), 1000)
      } else {
        scheduleAiIfNeeded()
      }
    })
  }

  function scheduleAiIfNeeded() {
    clearTimers()
    if (tutorialStep.value !== 0 || state.value.phase === 'finished') return
    if (state.value.currentSeat === humanSeat.value) return
    aiTimer = setTimeout(() => {
      const s = state.value
      if (s.phase === 'finished' || s.currentSeat === humanSeat.value) return
      const r = 1 + Math.floor(Math.random() * 6)
      const rolled = applyIslandsRoll(s, r, { withEvents: true }) as { state: IslandsState; events: IslandsEvent[] }
      const moves = getLegalMoves(rolled.state)
      if (moves.length === 0) {
        const skipped = applyIslandsEmptyRoll(rolled.state, { withEvents: true })
        state.value = skipped.state
        recordEvents(skipped.events)
      } else {
        const aiMove = chooseIslandsAiMove(rolled.state, false)
        if (aiMove) {
          fly(rolled.state, aiMove)
          return
        }
      }
      scheduleAiIfNeeded()
    }, prefs.reducedMotion.value ? 260 : 550)
  }

  function resetPlayback() {
    clearTimers()
    rolling.value = false
    animator.clear()
  }

  return {
    mode: readonly(mode),
    playerCount: readonly(playerCount),
    humanSeat: readonly(humanSeat),
    state: readonly(state),
    flight: animator.flight,
    rolling: readonly(rolling),
    selectedDelta: readonly(selectedDelta),
    selectedPlaneId: readonly(selectedPlaneId),
    longestFlight: readonly(longestFlight),
    feed: readonly(feed),
    tutorialStep: readonly(tutorialStep),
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
    destroy: resetPlayback,
  }
}
