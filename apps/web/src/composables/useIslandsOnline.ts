import { computed, readonly, ref } from 'vue'
import type { IslandsEvent, IslandsMode, IslandsState, LegalMove, PlaneId, Seat } from '@ludo/rules'
import { getLegalMoves, isIslandsState, SEAT_META } from '@ludo/rules'
import type { RoomPreviewResponse, RoomSeatSummary, RoomSummary, ServerWsEvent } from '@ludo/protocol'
import { ApiError, createRequestId, ensureSession, getRoomPreview, joinRoom } from '../services/apiClient'
import { LudoWsClient, type WsConnectionState } from '../services/wsClient'
import { formatIslandsEvents, type IslandsFeedItem, type IslandsPlayerView } from './useIslandsLocal'
import { useIslandsAnimator } from './useIslandsAnimator'
import { usePreferences } from './usePreferences'
import { useToast } from './useToast'

export type OnlineViewStage = 'loading' | 'preview' | 'waiting' | 'playing' | 'finished' | 'error'

export function useIslandsOnline(roomCodeInput: string) {
  const code = roomCodeInput.trim().toUpperCase()
  const prefs = usePreferences()
  const toast = useToast()
  const animator = useIslandsAnimator()
  let destroyed = false

  const stage = ref<OnlineViewStage>('loading')
  const errorText = ref('')
  const preview = ref<RoomPreviewResponse | null>(null)
  const room = ref<RoomSummary | null>(null)
  const game = ref<IslandsState | null>(null)
  const serverLegalMoves = ref<LegalMove[] | null>(null)
  const myPlayerId = ref('')
  const mySeat = ref<Seat | null>(null)
  const wsState = ref<WsConnectionState>('idle')
  const kickedReason = ref('')
  const deadlineAt = ref<number | null>(null)
  const serverTimeOffsetMs = ref(0)
  const remainingSeconds = ref<number | null>(null)
  const submitting = ref(false)
  const rolling = ref(false)
  const selectedDelta = ref<-1 | 0 | 1>(0)
  const selectedPlaneId = ref<PlaneId | null>(null)
  const longestFlight = ref(0)
  const feed = ref<IslandsFeedItem[]>([])
  const latestVersion = ref(0)

  let feedSeq = 0
  let currentGameId: string | null = null
  let serverCanRematch: boolean | null = null
  let wsClient: LudoWsClient | null = null
  let countdownTimer: ReturnType<typeof setInterval> | null = null

  function pushFeed(text: string, seat?: Seat) {
    feedSeq += 1
    feed.value = [{ id: feedSeq, text, ...(seat ? { seat } : {}) }, ...feed.value].slice(0, 25)
  }

  function startCountdownLoop() {
    if (countdownTimer) return
    countdownTimer = setInterval(() => {
      if (!deadlineAt.value || stage.value !== 'playing') {
        remainingSeconds.value = null
        return
      }
      const nowServer = Date.now() + serverTimeOffsetMs.value
      remainingSeconds.value = Math.max(0, Math.ceil((deadlineAt.value - nowServer) / 1000))
    }, 250)
  }

  const playersMap = computed<Record<Seat, IslandsPlayerView>>(() => {
    const seats = room.value?.seats ?? []
    const bySeat = new Map<Seat, RoomSeatSummary>()
    for (const s of seats) bySeat.set(s.seat as Seat, s)
    const active = game.value?.activeSeats ?? seats.map((s) => s.seat as Seat)

    const map = {} as Record<Seat, IslandsPlayerView>
    for (const seat of ['A', 'B', 'C', 'D'] as const) {
      const info = bySeat.get(seat)
      const isMe = mySeat.value === seat
      const activeSeat = active.includes(seat)
      map[seat] = {
        seat,
        nickname: info?.nickname || (activeSeat ? SEAT_META[seat].squadronName : '空岛'),
        isBot: Boolean(info?.isBot),
        isHuman: activeSeat && !info?.isBot,
        connected: info?.connected ?? activeSeat,
        takeover: Boolean((info as { takeover?: boolean } | undefined)?.takeover),
        ready: Boolean(info?.ready),
        isHost: Boolean(info?.isHost),
      }
    }
    return map
  })

  const isHost = computed(() => {
    if (!mySeat.value) return false
    return playersMap.value[mySeat.value]?.isHost ?? false
  })

  const canRematch = computed(() => {
    if (serverCanRematch !== null) return serverCanRematch
    if (isHost.value) return true
    const seats = room.value?.seats ?? []
    const hostOnline = seats.some((s) => s.isHost && !s.isBot && s.connected && !(s as { left?: boolean }).left)
    if (hostOnline) return false
    const onlineHumans = seats.filter(
      (s) => !s.isBot && s.connected && !(s as { left?: boolean }).left,
    )
    if (onlineHumans.length === 0) return false
    return onlineHumans[0]!.seat === mySeat.value
  })

  const myReady = computed(() => {
    if (!mySeat.value) return false
    return playersMap.value[mySeat.value]?.ready ?? false
  })

  const legalMoves = computed<LegalMove[]>(() => {
    if (!game.value || game.value.phase !== 'awaiting-move') return []
    if (serverLegalMoves.value && serverLegalMoves.value.length > 0) return serverLegalMoves.value
    return getLegalMoves(game.value)
  })

  const isMyTurn = computed(() => {
    if (!game.value || !mySeat.value || stage.value !== 'playing') return false
    return game.value.currentSeat === mySeat.value && game.value.phase !== 'finished'
  })

  function syncSelection() {
    const moves = legalMoves.value
    if (moves.length === 0) {
      selectedDelta.value = 0
      selectedPlaneId.value = null
      return
    }
    const zero = moves.filter((m) => m.delta === 0)
    if (zero.length > 0) {
      selectedDelta.value = 0
      selectedPlaneId.value = zero[0]!.planeId
    } else {
      selectedDelta.value = moves[0]!.delta as -1 | 0 | 1
      selectedPlaneId.value = moves[0]!.planeId
    }
  }

  function applySnapshotPayload(rawSnap: unknown, serverTime?: number, nextDeadline?: number | null) {
    if (typeof serverTime === 'number') {
      serverTimeOffsetMs.value = serverTime - Date.now()
    }
    if (nextDeadline !== undefined) {
      deadlineAt.value = nextDeadline
    }
    if (!rawSnap || typeof rawSnap !== 'object') return
    const obj = rawSnap as Record<string, unknown>

    if (obj.mySeat === 'A' || obj.mySeat === 'B' || obj.mySeat === 'C' || obj.mySeat === 'D') {
      mySeat.value = obj.mySeat
    }
    if (typeof obj.myPlayerId === 'string' && obj.myPlayerId) {
      myPlayerId.value = obj.myPlayerId
    }
    if (obj.room && typeof obj.room === 'object') {
      room.value = obj.room as RoomSummary
      const roomObj = obj.room as { canRematch?: unknown; gameId?: string | null; seats?: Array<{ seat: Seat; playerId?: string }> }
      if (typeof roomObj.canRematch === 'boolean') {
        serverCanRematch = roomObj.canRematch
      } else if (room.value?.status === 'waiting') {
        serverCanRematch = null
      }
      if (roomObj.gameId !== undefined) {
        currentGameId = roomObj.gameId ?? null
      }
      if (!mySeat.value && myPlayerId.value && Array.isArray(roomObj.seats)) {
        const found = roomObj.seats.find(
          (s) => s.playerId === myPlayerId.value,
        )
        if (found) mySeat.value = found.seat
      }
    }
    if (typeof obj.canRematch === 'boolean') {
      serverCanRematch = obj.canRematch
    }
    const maybeGame = obj.game ?? (isIslandsState(obj) ? obj : null)
    if (obj.game === null) {
      animator.clear()
      game.value = null
      currentGameId = null
    } else if (maybeGame && isIslandsState(maybeGame)) {
      if (game.value?.gameId !== maybeGame.gameId) animator.clear()
      game.value = maybeGame
      currentGameId = maybeGame.gameId
      if (maybeGame.version > latestVersion.value) latestVersion.value = maybeGame.version
      wsClient?.setLastVersion(latestVersion.value)
    }
    if (Array.isArray(obj.legalMoves)) {
      serverLegalMoves.value = obj.legalMoves as LegalMove[]
    } else if (game.value?.phase === 'awaiting-move') {
      serverLegalMoves.value = getLegalMoves(game.value)
    } else {
      serverLegalMoves.value = null
    }
    if (typeof obj.deadlineAt === 'number' || obj.deadlineAt === null) {
      deadlineAt.value = obj.deadlineAt as number | null
    }

    const roomStatus = room.value?.status
    if (game.value?.phase === 'finished' || roomStatus === 'finished') {
      stage.value = 'finished'
    } else if (roomStatus === 'playing' || Boolean(game.value)) {
      stage.value = 'playing'
      syncSelection()
    } else if (roomStatus === 'waiting') {
      stage.value = 'waiting'
    } else if (roomStatus === 'aborted' || roomStatus === 'closed') {
      stage.value = 'error'
      errorText.value = '房间已中止或已关闭'
    }
  }

  function handleWsEvent(ev: ServerWsEvent) {
    if (destroyed) return
    const stateTypes = ['snapshot', 'roomChanged', 'started', 'rolled', 'resolved', 'finished'] as const
    const isStateEvent = (stateTypes as readonly string[]).includes(ev.type)
    if (isStateEvent && typeof ev.version === 'number') {
      const eventGameId =
        (typeof ev.gameId === 'string' && ev.gameId) ||
        (ev.type === 'started' ? ev.gameId : null)
      const snapshotGameId =
        ev.snapshot && typeof ev.snapshot === 'object' && typeof (ev.snapshot as { gameId?: unknown }).gameId === 'string'
          ? ((ev.snapshot as { gameId: string }).gameId || null)
          : null
      const evGameId = eventGameId || snapshotGameId
      const isResetEvent =
        ev.type === 'started' ||
        (ev.type === 'roomChanged' && ev.status === 'waiting') ||
        (ev.type === 'snapshot' && (ev.snapshot as { room?: { status?: string } } | undefined)?.room?.status === 'waiting')
      const sameGameScope =
        !evGameId || !currentGameId || evGameId === currentGameId || isResetEvent
      if (!isResetEvent && sameGameScope && ev.version < latestVersion.value) {
        return
      }
      if (isResetEvent || ev.version >= latestVersion.value) {
        if (evGameId && !isResetEvent) {
          currentGameId = evGameId
        }
      }
    }

    if (typeof ev.serverTime === 'number') {
      serverTimeOffsetMs.value = ev.serverTime - Date.now()
    }
    if (typeof ev.version === 'number' && ev.version > latestVersion.value) {
      latestVersion.value = ev.version
    }

    switch (ev.type) {
      case 'snapshot': {
        // The server also broadcasts a same-version snapshot after every resolved.
        if (game.value && ev.version > game.value.version) animator.clear()
        submitting.value = false
        rolling.value = false
        applySnapshotPayload(ev.snapshot, ev.serverTime, ev.deadlineAt)
        break
      }
      case 'roomChanged': {
        submitting.value = false
        if (ev.room && typeof ev.room === 'object') {
          room.value = ev.room as RoomSummary
        }
        if (ev.status === 'waiting') {
          animator.clear()
          stage.value = 'waiting'
          game.value = null
          currentGameId = null
          serverCanRematch = null
          serverLegalMoves.value = null
        } else if (ev.status === 'aborted' || ev.status === 'closed') {
          stage.value = 'error'
          animator.clear()
          errorText.value = '房间已关闭或已中止'
        }
        break
      }
      case 'started': {
        animator.clear()
        submitting.value = false
        rolling.value = false
        currentGameId = ev.gameId
        serverCanRematch = null
        longestFlight.value = 0
        feed.value = []
        applySnapshotPayload(ev.snapshot, ev.serverTime, ev.deadlineAt)
        stage.value = 'playing'
        pushFeed('全员就位，航班起飞！')
        break
      }
      case 'rolled': {
        submitting.value = false
        rolling.value = false
        deadlineAt.value = ev.deadlineAt
        if (game.value) {
          game.value = {
            ...game.value,
            version: ev.version,
            rollId: ev.rollId,
            lastRoll: ev.value,
            isBonusRoll: ev.isBonusRoll,
            phase: 'awaiting-move',
          }
        }
        if (Array.isArray(ev.legalMoves)) {
          serverLegalMoves.value = ev.legalMoves as LegalMove[]
        } else if (game.value) {
          serverLegalMoves.value = getLegalMoves(game.value)
        }
        syncSelection()
        if (
          isMyTurn.value &&
          prefs.autoMoveOnlyFree.value &&
          legalMoves.value.length === 1 &&
          legalMoves.value[0]!.ticketCost === 0
        ) {
          confirmMove(legalMoves.value[0]!)
        }
        break
      }
      case 'resolved': {
        submitting.value = false
        rolling.value = false
        const before = game.value
        applySnapshotPayload(ev.snapshot, ev.serverTime, ev.deadlineAt)
        if (Array.isArray(ev.events)) {
          const evList = ev.events as IslandsEvent[]
          if (before && game.value && before.version < game.value.version) {
            animator.enqueue(before, game.value, evList)
          }
          for (const item of evList) {
            if (item.type === 'moved' && item.preview.progressGain > longestFlight.value) {
              longestFlight.value = item.preview.progressGain
            }
          }
          for (const line of formatIslandsEvents(evList, playersMap.value)) {
            pushFeed(line)
          }
        }
        break
      }
      case 'takeover': {
        const who = playersMap.value[ev.seat as Seat]?.nickname ?? ev.seat
        if (ev.takeover) {
          pushFeed(`${who} 已转为电脑托管`)
        } else {
          pushFeed(`${who} 已重连并收回控制权`)
        }
        break
      }
      case 'finished': {
        submitting.value = false
        rolling.value = false
        applySnapshotPayload(ev.snapshot, ev.serverTime, null)
        stage.value = 'finished'
        break
      }
      case 'rejected': {
        submitting.value = false
        rolling.value = false
        toast.error(ev.message || '操作未生效')
        if (ev.latestVersion > latestVersion.value) {
          wsClient?.send({ type: 'resume', roomCode: code, lastVersion: latestVersion.value })
        }
        break
      }
      case 'pong':
        break
    }
  }

  function connectSocket() {
    if (wsClient || destroyed) return
    startCountdownLoop()
    wsClient = new LudoWsClient({
      onStateChange: (s) => {
        wsState.value = s
      },
      onEvent: handleWsEvent,
      onKicked: (reason) => {
        kickedReason.value = reason
        toast.error(reason)
      },
    })
    wsClient.connect(code, latestVersion.value)
  }

  async function init() {
    stage.value = 'loading'
    errorText.value = ''
    try {
      const sess = await ensureSession(prefs.nickname.value.trim() || undefined)
      myPlayerId.value = sess.playerId
      if (sess.resumableRoom && sess.resumableRoom.roomCode === code) {
        mySeat.value = sess.resumableRoom.seat as Seat
        connectSocket()
        return
      }
      const prev = await getRoomPreview(code)
      preview.value = prev
      stage.value = 'preview'
    } catch (err) {
      stage.value = 'error'
      if (err instanceof ApiError) {
        errorText.value = err.message
      } else {
        errorText.value = '无法加载房间信息，请检查网络或房号'
      }
    }
  }

  async function confirmJoin(nicknameInput: string) {
    const clean = nicknameInput.trim()
    if (!clean) {
      toast.error('请先填写 1～12 个字符的呼号')
      return false
    }
    prefs.setNickname(clean)
    submitting.value = true
    try {
      const res = await joinRoom(code, { nickname: clean })
      if (!res.joined) {
        toast.error(res.reason || '加入房间失败')
        submitting.value = false
        return false
      }
      if (res.seat) mySeat.value = res.seat as Seat
      if (res.room) room.value = res.room
      stage.value = res.status === 'playing' ? 'playing' : res.status === 'finished' ? 'finished' : 'waiting'
      connectSocket()
      return true
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '加入房间失败')
      return false
    } finally {
      submitting.value = false
    }
  }

  function toggleReady() {
    if (!wsClient || wsState.value !== 'open') return
    wsClient.send({ type: 'ready', ready: !myReady.value, requestId: createRequestId('ready') })
  }

  function addBot(seat?: Seat) {
    if (!wsClient || wsState.value !== 'open') return
    wsClient.send({ type: 'addBot', ...(seat ? { seat } : {}), requestId: createRequestId('bot') })
  }

  function removeBot(seat?: Seat) {
    if (!wsClient || wsState.value !== 'open') return
    wsClient.send({ type: 'removeBot', ...(seat ? { seat } : {}), requestId: createRequestId('rmbot') })
  }

  function startMatch() {
    if (!wsClient || wsState.value !== 'open') return
    wsClient.send({ type: 'start', requestId: createRequestId('start') })
  }

  function rollDice() {
    if (!wsClient || wsState.value !== 'open' || !game.value || !isMyTurn.value) return
    if (animator.flight.value || game.value.phase !== 'awaiting-roll' || submitting.value) return
    submitting.value = true
    rolling.value = true
    wsClient.send({
      type: 'roll',
      gameId: game.value.gameId,
      rollId: game.value.rollId,
      expectedVersion: game.value.version,
      requestId: createRequestId(`roll-${game.value.rollId}`),
    })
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
    if (!wsClient || wsState.value !== 'open' || !game.value || !isMyTurn.value) return
    if ((!explicitMove && animator.flight.value) || game.value.phase !== 'awaiting-move' || submitting.value) return
    const move =
      explicitMove ??
      legalMoves.value.find(
        (m) =>
          m.delta === selectedDelta.value &&
          (m.planeId === selectedPlaneId.value || m.equivalentPlaneIds.includes(selectedPlaneId.value as PlaneId)),
      )
    if (!move) {
      toast.error('请先选择一架可移动飞机')
      return
    }
    submitting.value = true
    wsClient.send({
      type: 'move',
      gameId: game.value.gameId,
      rollId: game.value.rollId,
      expectedVersion: game.value.version,
      requestId: createRequestId(`move-${game.value.rollId}`),
      planeId: move.planeId,
      delta: move.delta,
    })
  }

  function requestRematch() {
    if (!wsClient || wsState.value !== 'open') return
    wsClient.send({ type: 'rematch', requestId: createRequestId('rematch') })
  }

  function leaveRoom() {
    if (wsClient && wsState.value === 'open') {
      wsClient.send({ type: 'leave', confirm: true, requestId: createRequestId('leave') })
    }
    destroy()
  }

  function destroy() {
    destroyed = true
    animator.clear()
    if (countdownTimer) {
      clearInterval(countdownTimer)
      countdownTimer = null
    }
    if (wsClient) {
      wsClient.disconnect()
      wsClient = null
    }
  }

  return {
    roomCode: code,
    stage: readonly(stage),
    errorText: readonly(errorText),
    preview: readonly(preview),
    room: readonly(room),
    game: readonly(game),
    flight: animator.flight,
    mySeat: readonly(mySeat),
    wsState: readonly(wsState),
    kickedReason: readonly(kickedReason),
    remainingSeconds: readonly(remainingSeconds),
    submitting: readonly(submitting),
    rolling: readonly(rolling),
    selectedDelta: readonly(selectedDelta),
    selectedPlaneId: readonly(selectedPlaneId),
    longestFlight: readonly(longestFlight),
    feed: readonly(feed),
    playersMap,
    isHost,
    canRematch,
    myReady,
    legalMoves,
    isMyTurn,
    mode: computed<IslandsMode>(() => (game.value?.mode ?? room.value?.mode ?? preview.value?.mode ?? 'express') as IslandsMode),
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
  }
}
