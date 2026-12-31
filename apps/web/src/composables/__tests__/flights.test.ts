import { h, shallowRef } from 'vue'
import { renderToString } from 'vue/server-renderer'
import IslandsBoard from '../../components/islands/IslandsBoard.vue'
import TradeBoard from '../../components/trade/TradeBoard.vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  applyIslandsMove, applyIslandsRoll, createIslandsGame, createTradeGame,
  rollTradeDice, type IslandsState, type PlaneId,
} from '@ludo/rules'
import { apronSlotCenter, crossSeaBezier } from '../../utils/islandsBoardGeometry'
import { tradeCenter, tradeFrame, tradePlan } from '../../utils/tradeFlight'
import { islandsFrame, islandsPlan } from '../useIslandsAnimator'
import { useIslandsLocal } from '../useIslandsLocal'
import { useIslandsOnline } from '../useIslandsOnline'
import { createTradeGameSession, loadSavedGame } from '../useTradeGame'

let receive: (event: object) => void
vi.mock('../../services/wsClient', () => ({
  LudoWsClient: class {
    constructor(callbacks: { onEvent: typeof receive }) { receive = callbacks.onEvent }
    connect() {}
    setLastVersion() {}
    disconnect() {}
  },
}))
vi.mock('../../services/apiClient', () => ({
  ensureSession: async () => ({ playerId: 'test', resumableRoom: { roomCode: 'TEST01', seat: 'A' } }),
}))

const frames = new Map<number, FrameRequestCallback>()
function advance(ms: number) {
  vi.advanceTimersByTime(ms)
  const pending = [...frames.values()]
  frames.clear()
  for (const cb of pending) cb(performance.now())
}

beforeEach(() => {
  vi.useFakeTimers()
  let id = 0
  let save: string | null = null
  vi.stubGlobal('localStorage', {
    getItem: () => save, setItem: (_key: string, value: string) => { save = value },
    removeItem: () => { save = null },
  })
  vi.stubGlobal('document', { hidden: false, addEventListener() {}, removeEventListener() {} })
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    frames.set(++id, cb)
    return id
  })
  vi.stubGlobal('cancelAnimationFrame', (key: number) => frames.delete(key))
})

afterEach(() => {
  frames.clear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

function resolve(state: IslandsState, roll: number, planeId: PlaneId) {
  const before = applyIslandsRoll(state, roll) as IslandsState
  const result = applyIslandsMove(before, { planeId, delta: 0 }, { withEvents: true })
  return { before, ...result, plan: islandsPlan(before, result.state, result.events, false)! }
}

describe('island flights', () => {
  it('uses the apron slot, expands hops and traces the printed cross-sea curve', () => {
    const game = createIslandsGame({ mode: 'express', startSeat: 'A' })
    const launch = resolve(game, 6, 'A-2').plan
    expect(launch.mover).toMatchObject(apronSlotCenter('A', 1, game.mode))
    expect(launch.landing).toBe(240)
    game.planes[0]!.progress = 15
    const { plan } = resolve(game, 5, 'A-1')
    expect(plan.legs.map(l => l.duration)).toEqual([122, 122, 122, 122, 122, 480])
    const { a, q, b } = crossSeaBezier('A')
    const mid = islandsFrame(plan, 5 * 122 + 240).planes[0]!
    expect(mid.x).toBeCloseTo((a.cx + 2 * q.cx + b.cx) / 4)
    expect(mid.y).toBeCloseTo((a.cy + 2 * q.cy + b.cy) / 4)
    expect(resolve(game, 1, 'A-1').plan.legs.map(l => l.duration)).toEqual([122, 300])
  })

  it('visits the center only once on overshoot and folds away on exact delivery', () => {
    const game = createIslandsGame({ startSeat: 'A' })
    game.planes[0]!.progress = 55
    const bounce = resolve(game, 4, 'A-1').plan
    expect(bounce.legs).toHaveLength(4)
    expect(bounce.legs[1]!.to).toEqual({ x: 750, y: 750 })
    expect(bounce.legs[3]!.to).toMatchObject({ x: bounce.mover.x, y: bounce.mover.y })
    const stamp = resolve(game, 2, 'A-1').plan
    expect(islandsFrame(stamp, stamp.duration).planes[0]!.scale).toBe(0)
  })

  it('keeps both victims at impact until landing and returns each to its own slot', () => {
    const game = createIslandsGame({ mode: 'express', playerCount: 2, startSeat: 'A' })
    for (const p of game.planes) if (p.seat === 'C') p.progress = 28
    const { plan, before, state, events } = resolve(game, 2, 'A-1')
    expect(plan.hidden.size).toBe(3)
    const last = islandsFrame(plan, plan.duration)
    plan.victims.forEach((v, i) => {
      expect(islandsFrame(plan, 120).planes[i]).toMatchObject(v.origin)
      expect(last.planes[i]).toMatchObject(apronSlotCenter('C', i, game.mode))
    })
    const reduced = islandsPlan(before, state, events, true)!
    expect(reduced.duration).toBeLessThan(100)
    for (const p of islandsFrame(reduced, 45).planes) {
      expect(p).toMatchObject({ rotation: 0, scale: 1, elevated: false })
    }
  })

  it('renders one copy per plane while launching into a stack', async () => {
    const local = useIslandsLocal()
    const { plan, before } = resolve(createIslandsGame({ mode: 'express', startSeat: 'A' }), 6, 'A-2')
    const html = await renderToString(h(IslandsBoard, {
      state: before, players: local.playersMap.value, flight: { plan, elapsed: shallowRef(120) },
    }))
    expect(html).toContain('class="animating-planes"')
    expect(html.match(/aria-label="海鸥号/g)).toHaveLength(2)
    expect(plan.neighbors).toHaveLength(1)
    expect(html).not.toContain('NaN')
    local.destroy()
  })

  it('defers tutorial progression and clears pending callbacks on restart', () => {
    const game = useIslandsLocal()
    game.startTutorial()
    game.selectDelta(1)
    game.confirmMove()
    advance(950)
    expect(game.tutorialStep.value).toBe(1)
    expect(game.flight.value).not.toBeNull()
    advance(400)
    advance(900)
    expect(game.tutorialStep.value).toBe(2)
    game.confirmMove()
    game.startTutorial()
    expect(frames.size).toBe(0)
    advance(3000)
    expect(game.tutorialStep.value).toBe(1)
    game.destroy()
  })

  it('retains same-version snapshots, accelerates a backlog and never rewinds the online game', async () => {
    const room = useIslandsOnline('TEST01')
    await room.init()
    const first = resolve(createIslandsGame({ startSeat: 'A' }), 2, 'A-1')
    const second = resolve(first.state, 3, 'C-1')
    for (const move of [first, second]) {
      if (move === first) receive({ type: 'snapshot', version: move.before.version, snapshot: { game: move.before } })
      const payload = { version: move.state.version, snapshot: { game: move.state } }
      receive({ type: 'resolved', ...payload, events: move.events })
      receive({ type: 'snapshot', ...payload })
    }
    expect(room.game.value?.version).toBe(second.state.version)
    expect(room.flight.value?.plan.mover.seat).toBe('A')
    advance(240)
    expect(room.flight.value?.plan.mover.seat).toBe('C')
    expect(room.game.value?.version).toBe(second.state.version)
    room.destroy()
    expect(frames.size).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('trade flights', () => {
  it('follows the ring past 31 and distinguishes a dice eight from a jump', () => {
    const game = createTradeGame()
    game.players.A.position = 30
    const next = rollTradeDice(game, 4, 4)
    const plan = tradePlan(game, next, false)!
    expect(plan.legs).toHaveLength(8)
    expect(plan.legs[1]!.to).toEqual(tradeCenter(0))
    expect(plan.landing / plan.fastRate).toBe(320)
    const jump = tradePlan({ ...game, phase: 'landing_decision' }, next, false)!
    expect(jump.legs).toHaveLength(1)
    expect(jump.landing / jump.fastRate).toBe(140)
    expect(tradeFrame(jump, 160).trail).toContain('Q')
    const reduced = tradePlan(game, next, true)!
    expect(tradeFrame(reduced, 40)).toMatchObject({ rotation: 0, scale: 1, trail: '' })
  })

  it.each([true, false])('keeps all four tokens above 32 clickable cells (compact=%s)', async compact => {
    const game = createTradeGame()
    const state = rollTradeDice(game, 4, 4)
    const plan = tradePlan(game, state, false)!
    const html = await renderToString(h(TradeBoard, {
      state, humanSeat: 'A', compact, flight: { plan, elapsed: shallowRef(54) },
    }))
    expect(html.match(/role="gridcell"/g)).toHaveLength(32)
    expect(html.match(/class="token-slot"/g)).toHaveLength(4)
    expect(html.indexOf('class="trade-planes"')).toBeGreaterThan(html.lastIndexOf('role="gridcell"'))
    expect(html).not.toContain('NaN')
  })

  it('persists before landing, resumes shared time after the airport and continues on timeout', () => {
    const random = vi.spyOn(Math, 'random').mockReturnValue(0)
    const session = createTradeGameSession()
    session.startNewGame({ seat: 'A' })
    random.mockReturnValueOnce(0).mockReturnValueOnce(0.2)
    session.rollHumanDice()
    expect(session.turnCountdown.value).toBeNull()
    expect(loadSavedGame()?.state.pendingDecisionKind).toBe('buy-airport')
    session.chooseLanding('airport-buy')
    expect(session.state.value?.players.A.position).toBe(3)
    advance(500)
    expect(session.turnCountdown.value).toBe(35)
    advance(4000)
    session.chooseLanding('airport-buy')
    expect(session.turnCountdown.value).toBeNull()
    expect(loadSavedGame()?.state.players.A.position).toBe(6)
    session.setAiSpeed('fast')
    advance(210)
    expect(session.turnCountdown.value).toBe(31)
    advance(31000)
    expect(session.state.value?.currentSeat).toBe('B')
    advance(300)
    expect(session.flight.value?.plan.seat).toBe('B')
    session.loadSavedGame()
    expect(session.flight.value).toBeNull()
    session.destroy()
    expect(frames.size).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('holds the duel clock until touchdown and pauses after the reveal', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0)
    const session = createTradeGameSession()
    session.startNewGame({ seat: 'A' })
    const state = session.state.value!
    state.players.B.position = 2
    state.ownership['2'] = { owner: 'B', level: 0, paidCost: 40 }
    session.rollHumanDice()
    expect(session.humanInDuel.value).toBe(false)
    advance(400)
    expect(session.turnCountdown.value).toBe(5)
    advance(5000)
    expect(session.lastDuelReveal.value).not.toBeNull()
    advance(40000)
    expect(session.turnCountdown.value).toBeNull()
    session.dismissDuelReveal()
    expect(session.turnCountdown.value).toBe(35)
    session.destroy()
  })
})
