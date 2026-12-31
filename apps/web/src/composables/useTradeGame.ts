import { computed, readonly, ref } from 'vue'
import type { Seat } from '@ludo/rules'
import {
  createTradeGame,
  decideTradeAiStep,
  deserializeTradeSnapshot,
  formatWan,
  getOwnedCells,
  INDUSTRY_LABELS,
  LAP_DISTANCE,
  netWorth,
  resolveTradeDuel,
  rollTradeDice,
  applyTradeLandingChoice,
  applyTradeForcedSell,
  applyTradeUpgrade,
  computeDuelHint,
  computeRent,
  getTradeCell,
  canTradeSnatch,
  serializeTradeSnapshot,
  createLcgRng,
  TradeRuleError,
  AIRPORT_FEE,
  AIRPORT_TOTAL_COST,
  JUMP_CARGO_INCOME,
  UPGRADE_COST,
  DUEL_ORDER_INCOME,
} from '@ludo/rules'
import type {
  TradeLandingChoice,
  TradeRoute,
  TradeState,
} from '@ludo/rules'
import { tradePlan, type TradePlan } from '../utils/tradeFlight'
import { useFlightQueue } from './useFlightQueue'
import { usePreferences } from './usePreferences'
import { useToast } from './useToast'

export const TRADE_STORAGE_KEY = 'ludo:trade-2:save'

export type TradeDuelVariant = 'baseline' | 'hint'
export type TradeAiSpeed = 'normal' | 'fast'

export interface TradeActivityItem {
  id: number
  round: number
  text: string
  seat?: Seat
}

export interface TradeDuelReveal {
  round: number
  cellIndex: number
  visitor: Seat
  defender: Seat
  visitorChoice: TradeRoute
  defenderChoice: TradeRoute
  winnerSeat: Seat
  winnerRole: 'visitor' | 'defender'
  reward: number
}

export interface TradeCompanyStat {
  seat: Seat
  cash: number
  cost: number
  worth: number
  ownedCount: number
  lapIncomes: number
  duelWins: number
  rentIncome: number
  diceRemainder: number
}

export interface TradeSaveMeta {
  round: number
  humanWorth: number
  netWorthText: string
  humanSeat: Seat
}

interface TradeSaveRecord {
  humanSeat: Seat
  duelVariant: TradeDuelVariant
  snapshot: string
  events?: TradeActivityItem[]
  savedAt?: number
}

export const TRADE_COMPANY_NAMES: Record<Seat, string> = {
  A: '云帆航空',
  B: '长风航空',
  C: '琥珀航空',
  D: '青梧航空',
}

const SEAT_LIST: readonly Seat[] = ['A', 'B', 'C', 'D']

function readSaveRecord(): TradeSaveRecord | null {
  try {
    const raw = localStorage.getItem(TRADE_STORAGE_KEY)
    if (!raw) return null
    const rec = JSON.parse(raw) as Partial<TradeSaveRecord>
    if (!rec || typeof rec !== 'object' || typeof rec.snapshot !== 'string') return null
    if (rec.humanSeat !== 'A' && rec.humanSeat !== 'B' && rec.humanSeat !== 'C' && rec.humanSeat !== 'D') {
      return null
    }
    deserializeTradeSnapshot(rec.snapshot)
    return {
      humanSeat: rec.humanSeat,
      duelVariant: rec.duelVariant === 'hint' ? 'hint' : 'baseline',
      snapshot: rec.snapshot,
      events: Array.isArray(rec.events) ? rec.events : [],
    }
  } catch {
    return null
  }
}

export function hasSavedGame(): boolean {
  return readSaveRecord() !== null
}

export function clearSavedGame(): void {
  try {
    localStorage.removeItem(TRADE_STORAGE_KEY)
  } catch {
    // Storage unavailable (private mode).
  }
}

export function getSavedGameMeta(): TradeSaveMeta | null {
  const rec = readSaveRecord()
  if (!rec) return null
  try {
    const state = deserializeTradeSnapshot(rec.snapshot)
    const worth = netWorth(state, rec.humanSeat)
    return {
      round: state.round,
      humanWorth: worth,
      netWorthText: formatWan(worth),
      humanSeat: rec.humanSeat,
    }
  } catch {
    return null
  }
}

export function labelTradeRoute(route: TradeRoute): string {
  return route === 'passenger' ? '客运' : '货运'
}

function randomSeed(): number {
  return ((Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0) || 12345
}

/**
 * 创建《空港商会》(trade-2) 单机状态管理器。
 * 每个对局视图实例化一份独立会话；持久化统一读写 `ludo:trade-2:save`。
 */
export function createTradeGameSession() {
  const toast = useToast()

  const state = ref<TradeState | null>(null)
  const humanSeat = ref<Seat>('A')
  const duelVariant = ref<TradeDuelVariant>('baseline')
  const aiSpeed = ref<TradeAiSpeed>('normal')
  const flights = useFlightQueue<TradePlan>(plan => aiSpeed.value === 'fast' ? plan.fastRate : 1)
  const autoRoll = ref(false)
  const autoRollCountdown = ref(5)
  const turnCountdown = ref<number | null>(null)
  const lastDuelReveal = ref<TradeDuelReveal | null>(null)
  const events = ref<TradeActivityItem[]>([])

  let timer: ReturnType<typeof setTimeout> | null = null
  let tickTimer: ReturnType<typeof setInterval> | null = null
  let eventSeq = 0
  let destroyed = false
  let countdownKey = ''
  let turnBudgetKey = ''
  let turnBudgetRemain = 35

  function pushEvent(text: string, seat?: Seat) {
    eventSeq += 1
    events.value = [
      { id: eventSeq, round: state.value?.round ?? 1, text, ...(seat ? { seat } : {}) },
      ...events.value,
    ].slice(0, 80)
  }

  function persist() {
    if (!state.value) return
    if (state.value.phase === 'finished') {
      clearSavedGame()
      return
    }
    try {
      const rec: TradeSaveRecord = {
        humanSeat: humanSeat.value,
        duelVariant: duelVariant.value,
        snapshot: serializeTradeSnapshot(state.value),
        events: events.value.slice(0, 30),
        savedAt: Date.now(),
      }
      localStorage.setItem(TRADE_STORAGE_KEY, JSON.stringify(rec))
    } catch {
      // Ignore quota/storage errors; in-memory game keeps running.
    }
  }

  function describeEntry(type: string, amount: number, detail: string): string {
    const known: Record<string, string> = {
      'lap-income': `满圈航行奖励 +${formatWan(amount)}`,
      'contract-income': `邮运合同入账 +${formatWan(amount)}`,
      'buy-land': `购入新地产（-${formatWan(Math.abs(amount))}）`,
      'airport-fee': `支付支线机场航线费 ${formatWan(Math.abs(amount))}`,
      'airport-land': `机场飞购旅游站（-${formatWan(Math.abs(amount))}）`,
      'jump-cargo': `跳航运货分红 +${formatWan(amount)}（免租）`,
      'jump-snatch': `跳航抢购新站（-${formatWan(Math.abs(amount))}）`,
      'rent-paid': `支付租金 ${formatWan(Math.abs(amount))}`,
      'rent-received': `收取租金 +${formatWan(amount)}`,
      'duel-order': `赢得争单银行订单 +${formatWan(amount)}`,
      upgrade: `远程扩建 +1 级（-${formatWan(Math.abs(amount))}）`,
      'forced-sell': `强卖地产八折回款 +${formatWan(amount)}`,
      'restructure-bank': '触发破产重组，银行注资至 3 万',
    }
    if (known[type]) return known[type]
    return `${detail || type}（${amount >= 0 ? '+' : ''}${formatWan(amount)}）`
  }

  function commit(next: TradeState) {
    const prev = state.value
    if (prev) {
      const newEntries = next.ledger.slice(prev.ledger.length)
      for (const entry of newEntries) {
        const prefix = entry.seat === humanSeat.value ? '你' : `${entry.seat} 公司`
        pushEvent(`${prefix} · ${describeEntry(entry.type, entry.amount, entry.detail ?? '')}`, entry.seat)
      }
      if (prev.round !== next.round && next.phase !== 'finished') {
        pushEvent(`第 ${next.round} 轮开始，由 ${next.currentSeat} 公司先手`)
      }
    }
    state.value = next
    persist()

    // Always save the complete rule transition. Playback is transient and never replayed on load.
    if (prev) {
      const plan = tradePlan(prev, next, flights.reducedMotion.value)
      if (plan) flights.play(plan, () => scheduleNext())
    }
  }

  function clearTimers() {
    if (timer !== null) {
      clearTimeout(timer)
      timer = null
    }
    if (tickTimer !== null) {
      clearInterval(tickTimer)
      tickTimer = null
    }
  }

  /** 是否需要真人亲自输入（含真人作为驻守方的争单暗选） */
  const needsHumanInput = computed<boolean>(() => {
    const s = state.value
    if (flights.active.value || !s || s.phase === 'finished') return false
    if (s.phase === 'duel' && s.pendingDuelOpponent === humanSeat.value) return true
    return s.currentSeat === humanSeat.value
  })

  /** 当前真人是否需要暗选争单（作为来客或驻守方） */
  const humanInDuel = computed<boolean>(() => {
    const s = state.value
    if (flights.active.value || !s || s.phase !== 'duel') return false
    return s.currentSeat === humanSeat.value || s.pendingDuelOpponent === humanSeat.value
  })

  const isHumanTurn = computed<boolean>(() => {
    const s = state.value
    return !!s && s.currentSeat === humanSeat.value
  })

  const companyStats = computed<TradeCompanyStat[]>(() => {
    const s = state.value
    if (!s) return []
    return SEAT_LIST.map((seat) => {
      const cells = getOwnedCells(s, seat)
      let cost = 0
      let rentIncome = 0
      for (const c of cells) {
        const o = s.ownership[String(c)]
        if (o) cost += o.paidCost
      }
      for (const l of s.ledger) {
        if (l.seat === seat && l.type === 'rent-received') rentIncome += l.amount
      }
      const p = s.players[seat]
      return {
        seat,
        cash: p.cash,
        cost,
        worth: netWorth(s, seat),
        ownedCount: cells.length,
        lapIncomes: p.lapIncomeCount,
        duelWins: p.duelWins,
        rentIncome,
        diceRemainder: p.diceRemainder,
      }
    })
  })

  const humanRemainderSteps = computed<number>(() => {
    const s = state.value
    if (!s) return LAP_DISTANCE
    return LAP_DISTANCE - s.players[humanSeat.value].diceRemainder
  })

  function armInterval(key: string, seconds: number, onDone: () => void, onTick?: (remain: number) => void) {
    if (tickTimer !== null && countdownKey === key) return
    if (tickTimer !== null) clearInterval(tickTimer)
    countdownKey = key
    let remain = seconds
    turnCountdown.value = seconds
    onTick?.(remain)
    tickTimer = setInterval(() => {
      if (document.hidden) return
      remain -= 1
      turnCountdown.value = remain
      onTick?.(remain)
      if (remain <= 0) {
        if (tickTimer !== null) clearInterval(tickTimer)
        tickTimer = null
        turnCountdown.value = null
        onDone()
      }
    }, 1000)
  }

  function clearTickOnly() {
    if (tickTimer !== null) {
      clearInterval(tickTimer)
      tickTimer = null
    }
    countdownKey = ''
    turnCountdown.value = null
  }

  function handleHumanTimeout() {
    const s = state.value
    if (!s || s.phase === 'finished') return
    turnBudgetKey = ''
    turnBudgetRemain = 35
    toast.info('操作超时，已按系统基线策略代行本步')
    try {
      if (s.phase === 'duel' && humanInDuel.value) {
        const rng = createLcgRng(s.rngState)
        const route: TradeRoute = rng() < 0.5 ? 'passenger' : 'cargo'
        submitHumanDuel(route)
      } else if (s.currentSeat === humanSeat.value) {
        stepAi()
      }
    } catch {
      // Defensive: never throw inside timer
    } finally {
      scheduleNext()
    }
  }

  /** 驱动一步 AI（或超时基线代行）；若真人需暗选争单则拒绝执行 */
  function stepAi(): boolean {
    const s = state.value
    if (!s || s.phase === 'finished') return false
    if (s.phase === 'duel' && s.pendingDuelOpponent === humanSeat.value) return false
    try {
      const before = s.version
      const rng = createLcgRng(s.rngState)
      const next = decideTradeAiStep(s, rng, { variant: duelVariant.value })
      if (next.version === before) return false
      const advancedRng = rng.getState()
      const syncedNext = advancedRng !== s.rngState ? { ...next, rngState: advancedRng } : next
      commit(syncedNext)
      return true
    } catch (err) {
      handleError(err)
      return false
    }
  }

  function handleError(err: unknown) {
    if (err instanceof TradeRuleError) {
      toast.error(err.message)
    } else {
      toast.error(err instanceof Error ? err.message : '操作失败，请重试')
    }
  }

  /** 核心调度循环：非真人回合按速度自动推进，真人回合停下等待并计时 */
  function scheduleNext(delayMs?: number) {
    if (timer !== null) {
      clearTimeout(timer)
      timer = null
    }
    // Pause input and AI at the same boundary. Keep the shared decision budget.
    if (flights.active.value || lastDuelReveal.value !== null) {
      clearTickOnly()
      return
    }
    const s = state.value
    if (!s || s.phase === 'finished' || destroyed) {
      clearTickOnly()
      return
    }

    const humanDefendingDuel = s.phase === 'duel' && s.pendingDuelOpponent === humanSeat.value

    if (s.currentSeat === humanSeat.value || humanDefendingDuel) {
      if (s.phase === 'duel' && humanInDuel.value) {
        armInterval(`duel-${s.version}-${s.currentSeat}`, 5, handleHumanTimeout)
      } else if (s.phase === 'roll' && s.currentSeat === humanSeat.value) {
        if (autoRoll.value) {
          armInterval(`roll-auto-${s.version}`, 5, () => rollHumanDice(), (r) => {
            autoRollCountdown.value = r
          })
        } else {
          clearTickOnly()
        }
      } else if (
        (s.phase === 'landing_decision' || s.phase === 'forced_sell' || s.phase === 'upgrade') &&
        s.currentSeat === humanSeat.value
      ) {
        const budgetKey = `${s.gameId}:${s.round}:${s.currentSeat}`
        if (turnBudgetKey !== budgetKey) {
          turnBudgetKey = budgetKey
          turnBudgetRemain = 35
        }
        const initialRemain = Math.max(1, turnBudgetRemain)
        armInterval(`decision-${budgetKey}`, initialRemain, handleHumanTimeout, (r) => {
          turnBudgetRemain = r
        })
      } else {
        clearTickOnly()
      }
      return
    }

    clearTickOnly()
    const delay = delayMs ?? (aiSpeed.value === 'fast' ? 300 : 1200)
    timer = setTimeout(() => {
      timer = null
      if (!state.value || destroyed || document.hidden || lastDuelReveal.value !== null) return
      if (stepAi()) {
        scheduleNext()
      }
    }, delay)
  }

  function setAutoRoll(enabled: boolean) {
    autoRoll.value = enabled
    scheduleNext()
  }

  function setAiSpeed(speed: TradeAiSpeed) {
    aiSpeed.value = speed
    const s = state.value
    if (s && s.currentSeat !== humanSeat.value && !(s.phase === 'duel' && s.pendingDuelOpponent === humanSeat.value)) {
      scheduleNext()
    }
  }

  function rollHumanDice() {
    const s = state.value
    if (flights.active.value || !s || s.phase !== 'roll' || s.currentSeat !== humanSeat.value) return
    clearTimers()
    const isLuckyKing = usePreferences().nickname.value.trim() === '至尊飞机王'
    const d1 = isLuckyKing ? 6 : 1 + Math.floor(Math.random() * 6)
    const d2 = isLuckyKing ? 6 : 1 + Math.floor(Math.random() * 6)
    try {
      const next = rollTradeDice(s, d1, d2)
      commit(next)
      pushEvent(`你掷出 ${d1} + ${d2} = ${d1 + d2} 点`, humanSeat.value)
      scheduleNext(450)
    } catch (err) {
      handleError(err)
    }
  }

  function chooseLanding(choice: TradeLandingChoice) {
    const s = state.value
    if (flights.active.value || !s || s.phase !== 'landing_decision' || s.currentSeat !== humanSeat.value) return
    try {
      commit(applyTradeLandingChoice(s, choice))
      scheduleNext()
    } catch (err) {
      handleError(err)
    }
  }

  function forcedSellCell(cellIndex: number) {
    const s = state.value
    if (flights.active.value || !s || s.phase !== 'forced_sell' || s.currentSeat !== humanSeat.value) return
    try {
      commit(applyTradeForcedSell(s, cellIndex))
      scheduleNext()
    } catch (err) {
      handleError(err)
    }
  }

  function upgradeCell(cellIndex: number | null) {
    const s = state.value
    if (flights.active.value || !s || s.phase !== 'upgrade' || s.currentSeat !== humanSeat.value) return
    try {
      commit(applyTradeUpgrade(s, cellIndex))
      scheduleNext()
    } catch (err) {
      handleError(err)
    }
  }

  /** 真人提交争单暗选：真人可能是来客（currentSeat）或驻守方（pendingDuelOpponent） */
  function submitHumanDuel(route: TradeRoute) {
    const s = state.value
    if (flights.active.value || !s || s.phase !== 'duel' || !humanInDuel.value) return
    clearTickOnly()
    const isHumanVisitor = s.currentSeat === humanSeat.value
    const aiSeat: Seat | null = isHumanVisitor ? s.pendingDuelOpponent : s.currentSeat
    if (!aiSeat) return

    // 不读取未揭示的真人选择；AI 独立从持久化 rngState 抽取
    const rng = createLcgRng(s.rngState)
    const hint: TradeRoute | null = duelVariant.value === 'hint'
      ? computeDuelHint(aiSeat, s.players[aiSeat].position)
      : null

    let visitorChoice: TradeRoute
    let defenderChoice: TradeRoute
    if (isHumanVisitor) {
      visitorChoice = route
      if (hint) {
        defenderChoice = rng() < 0.65 ? hint : hint === 'passenger' ? 'cargo' : 'passenger'
      } else {
        defenderChoice = rng() < 0.5 ? 'passenger' : 'cargo'
      }
    } else {
      if (hint) {
        visitorChoice = rng() < 0.65 ? hint : hint === 'passenger' ? 'cargo' : 'passenger'
      } else {
        visitorChoice = rng() < 0.5 ? 'passenger' : 'cargo'
      }
      defenderChoice = route
    }

    try {
      const draft: TradeState = { ...s, rngState: rng.getState() }
      const next = resolveTradeDuel(draft, visitorChoice, defenderChoice)
      const defender = s.pendingDuelOpponent as Seat
      const winnerSeat: Seat = visitorChoice === defenderChoice ? defender : s.currentSeat
      lastDuelReveal.value = {
        round: s.round,
        cellIndex: s.pendingDuelCell ?? s.players[s.currentSeat].position,
        visitor: s.currentSeat,
        defender,
        visitorChoice,
        defenderChoice,
        winnerSeat,
        winnerRole: winnerSeat === s.currentSeat ? 'visitor' : 'defender',
        reward: DUEL_ORDER_INCOME,
      }
      commit(next)
      pushEvent(
        `争单揭晓：来客(${s.currentSeat})选${labelTradeRoute(visitorChoice)}，驻守(${defender})选${labelTradeRoute(defenderChoice)} → ${winnerSeat} 得 1 万订单`,
        winnerSeat,
      )
      // 揭示结果保留展示，待真人点击「继续经营」再推进后续扩建与 AI 快进
      clearTimers()
      turnCountdown.value = null
    } catch (err) {
      handleError(err)
    }
  }

  function dismissDuelReveal() {
    if (!lastDuelReveal.value) return
    lastDuelReveal.value = null
    scheduleNext()
  }

  function startNewGame(options: { seat?: Seat; duelVariant?: TradeDuelVariant } = {}) {
    flights.clear()
    clearTimers()
    turnBudgetKey = ''
    turnBudgetRemain = 35
    const pool: Seat[] = options.seat ? [options.seat] : [...SEAT_LIST]
    const picked = pool[Math.floor(Math.random() * pool.length)] ?? 'A'
    humanSeat.value = picked
    duelVariant.value = options.duelVariant ?? 'baseline'
    lastDuelReveal.value = null
    events.value = []
    eventSeq = 0
    const startSeat = SEAT_LIST[Math.floor(Math.random() * SEAT_LIST.length)] ?? 'A'
    const initial = createTradeGame({
      gameId: `trade-${Date.now().toString(36)}`,
      startSeat,
      activeSeats: ['A', 'B', 'C', 'D'],
      seed: randomSeed(),
    })
    state.value = initial
    pushEvent(`新局开局！你执掌 ${picked} 公司（${TRADE_COMPANY_NAMES[picked]}），本局 ${startSeat} 先手`, picked)
    persist()
    scheduleNext()
    return initial
  }

  function loadSavedGame(): TradeState | null {
    flights.clear()
    clearTimers()
    turnBudgetKey = ''
    turnBudgetRemain = 35
    const rec = readSaveRecord()
    if (!rec) return null
    try {
      const loaded = deserializeTradeSnapshot(rec.snapshot)
      humanSeat.value = rec.humanSeat
      duelVariant.value = rec.duelVariant
      state.value = loaded
      events.value = rec.events ?? []
      eventSeq = events.value.reduce((m, e) => Math.max(m, e.id), 0)
      lastDuelReveal.value = null
      pushEvent(`已恢复本地存档（第 ${loaded.round} 轮），精确回到待决进度`, humanSeat.value)
      scheduleNext()
      return loaded
    } catch {
      clearSavedGame()
      return null
    }
  }

  function restartSameSeat() {
    startNewGame({ seat: humanSeat.value, duelVariant: duelVariant.value })
  }

  function returnToHomeCleanup() {
    flights.clear()
    clearTimers()
    if (state.value && state.value.phase !== 'finished') {
      persist()
    }
  }

  function onVisibilityChange() {
    if (document.hidden) {
      if (timer !== null) {
        clearTimeout(timer)
        timer = null
      }
      clearTickOnly()
      persist()
    } else {
      scheduleNext()
    }
  }

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibilityChange)
  }

  function destroy() {
    destroyed = true
    flights.clear()
    clearTimers()
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', onVisibilityChange)
    }
  }

  return {
    state,
    humanSeat: readonly(humanSeat),
    duelVariant: readonly(duelVariant),
    aiSpeed: readonly(aiSpeed),
    flight: flights.active,
    autoRoll: readonly(autoRoll),
    autoRollCountdown: readonly(autoRollCountdown),
    turnCountdown: readonly(turnCountdown),
    lastDuelReveal: readonly(lastDuelReveal),
    events: readonly(events),
    companyStats,
    humanRemainderSteps,
    needsHumanInput,
    humanInDuel,
    isHumanTurn,
    startNewGame,
    loadSavedGame,
    clearSavedGame,
    persist,
    setAiSpeed,
    setAutoRoll,
    rollHumanDice,
    chooseLanding,
    forcedSellCell,
    upgradeCell,
    submitHumanDuel,
    dismissDuelReveal,
    restartSameSeat,
    returnToHomeCleanup,
    destroy,
  }
}

export type UseTradeGameReturn = ReturnType<typeof createTradeGameSession>

export function useTradeGame(options?: { autoLoad?: boolean }) {
  const session = createTradeGameSession()
  if (options?.autoLoad) {
    session.loadSavedGame()
  }
  return session
}

/** 顶层便捷函数：读取本地存档（供页面预览或 Leader 集成调用） */
export function loadSavedGame(): { state: TradeState; humanSeat: Seat; duelVariant: TradeDuelVariant } | null {
  const rec = readSaveRecord()
  if (!rec) return null
  try {
    const state = deserializeTradeSnapshot(rec.snapshot)
    return { state, humanSeat: rec.humanSeat, duelVariant: rec.duelVariant }
  } catch {
    clearSavedGame()
    return null
  }
}

/** 顶层便捷函数：直接创建一局新 trade-2 状态（完整会话请用 useTradeGame()） */
export function startNewGame(options: { seat?: Seat; duelVariant?: TradeDuelVariant } = {}): TradeState {
  void options
  const startSeat = SEAT_LIST[Math.floor(Math.random() * SEAT_LIST.length)] ?? 'A'
  return createTradeGame({
    gameId: `trade-${Date.now().toString(36)}`,
    startSeat,
    activeSeats: ['A', 'B', 'C', 'D'],
    seed: randomSeed(),
  })
}

/** 扩建后租金预览（与 computeRent 同公式） */
export function previewRentAfterUpgrade(state: TradeState, cellIndex: number): { current: number; next: number } {
  const current = computeRent(state, cellIndex)
  const own = state.ownership[String(cellIndex)]
  const cell = getTradeCell(cellIndex)
  if (!own || own.level >= 3) return { current, next: current }
  const nextLevel = own.level + 1
  let industryCount = 0
  for (const key of Object.keys(state.ownership)) {
    const o = state.ownership[key]
    if (o && o.owner === own.owner && cell.industry && getTradeCell(Number(key)).industry === cell.industry) {
      industryCount += 1
    }
  }
  const chainBonus = industryCount >= 2 ? 4 : 0
  const next = Math.round(cell.price * 0.2) + nextLevel * 6 + chainBonus
  return { current, next }
}

export {
  INDUSTRY_LABELS,
  AIRPORT_FEE,
  AIRPORT_TOTAL_COST,
  JUMP_CARGO_INCOME,
  UPGRADE_COST,
  canTradeSnatch,
  formatWan,
}
