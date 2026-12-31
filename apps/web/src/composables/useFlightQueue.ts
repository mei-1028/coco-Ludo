import { shallowRef, type ShallowRef } from 'vue'
import { usePreferences } from './usePreferences'

interface Timeline {
  duration: number
  reduced: boolean
}

export interface Playback<T> {
  plan: T
  elapsed: ShallowRef<number>
}

// Only the overlay reads elapsed. The board and controls update once per flight.
export function useFlightQueue<T extends Timeline>(rate: (plan: T) => number = () => 1) {
  const { reducedMotion } = usePreferences()
  const active = shallowRef<Playback<T> | null>(null)
  const queue: { plan: T; complete?: () => void }[] = []
  let frame: number | null = null
  let last = 0

  function start() {
    const entry = queue[0]
    if (!entry) return
    active.value = { plan: entry.plan, elapsed: shallowRef(0) }
    last = performance.now()
    frame = requestAnimationFrame(tick)
  }

  function tick(now: number) {
    const current = active.value
    if (!current) return
    const { plan, elapsed } = current
    const speed = queue.length > 1 ? 1.8 : rate(plan)
    elapsed.value += Math.max(0, now - last) * speed
    last = now
    if (elapsed.value < plan.duration && (!reducedMotion.value || plan.reduced)) {
      frame = requestAnimationFrame(tick)
      return
    }
    frame = null
    active.value = null
    const entry = queue.shift()!
    start()
    entry.complete?.()
  }

  function play(plan: T, complete?: () => void) {
    if (typeof requestAnimationFrame !== 'function') {
      complete?.()
      return
    }
    queue.push({ plan, complete })
    if (!active.value) start()
  }

  function clear() {
    if (frame !== null) cancelAnimationFrame(frame)
    frame = null
    queue.length = 0
    active.value = null
  }

  return { active, play, clear, reducedMotion }
}
