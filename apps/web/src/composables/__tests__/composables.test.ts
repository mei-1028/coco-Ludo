import { beforeEach, describe, expect, it } from 'vitest'
import { useIslandsLocal } from '../useIslandsLocal'
import { createTradeGameSession, clearSavedGame, hasSavedGame, getSavedGameMeta } from '../useTradeGame'

const memStore = new Map<string, string>()

beforeEach(() => {
  memStore.clear()
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (k: string) => memStore.get(k) ?? null,
      setItem: (k: string, v: string) => {
        memStore.set(k, String(v))
      },
      removeItem: (k: string) => {
        memStore.delete(k)
      },
      clear: () => memStore.clear(),
    },
  })
})

describe('useIslandsLocal', () => {
  it('runs the 2-step tutorial cleanly and switches to normal match', () => {
    const local = useIslandsLocal()
    local.startTutorial()
    expect(local.tutorialStep.value).toBe(1)
    expect(local.state.value.lastRoll).toBe(4)
    expect(local.legalMoves.value.some((m) => m.delta === 1 && m.toProgress === 32)).toBe(true)

    local.skipTutorial()
    expect(local.tutorialStep.value).toBe(0)
    expect(local.state.value.rulesVersion).toBe('islands-2')
    local.destroy()
  })
})

describe('useTradeGame (trade-2)', () => {
  it('persists localStorage snapshot on start and resumes exact state', () => {
    clearSavedGame()
    expect(hasSavedGame()).toBe(false)

    const session = createTradeGameSession()
    const initial = session.startNewGame({ seat: 'A', duelVariant: 'hint' })
    expect(initial.rulesVersion).toBe('trade-2')
    expect(hasSavedGame()).toBe(true)
    expect(getSavedGameMeta()?.humanSeat).toBe('A')
    session.destroy()

    const resumed = createTradeGameSession()
    const loaded = resumed.loadSavedGame()
    expect(loaded).not.toBeNull()
    expect(loaded?.gameId).toBe(initial.gameId)
    expect(resumed.humanSeat.value).toBe('A')
    resumed.destroy()
  })
})
