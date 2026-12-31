import { TRADE_BOARD, type Seat, type TradeState } from '@ludo/rules'
import type { Playback } from '../composables/useFlightQueue'
import { between, clamp, ease, heading, sampleLegs, turn, type Leg } from './flight'

export interface TradePlan {
  seat: Seat
  origin: number
  destination: number
  legs: Leg[]
  landing: number
  duration: number
  fastRate: number
  reduced: boolean
}

export type TradeFlight = Playback<TradePlan>

// Positions are measured in cells so a mid-flight resize also rescales the arc.
export function tradeCenter(index: number) {
  const cell = TRADE_BOARD[index % TRADE_BOARD.length]!
  return { x: cell.x + 0.5, y: cell.y + 0.5 }
}

export const runwayHeading = (index: number) => heading(tradeCenter(index), tradeCenter(index + 1))

export function tradePlan(before: TradeState, next: TradeState, reduced: boolean): TradePlan | null {
  const seat = before.currentSeat
  const origin = before.players[seat].position
  const destination = next.players[seat].position
  if (origin === destination) return null
  const from = tradeCenter(origin)
  const to = tradeCenter(destination)
  const legs: Leg[] = []
  let fastRate = 1
  if (reduced) {
    legs.push({ from, to, lift: 0, duration: 85 })
  } else if (before.phase === 'roll') {
    const steps = (destination - origin + 32) % 32
    for (let i = 0; i < steps; i++) {
      const a = tradeCenter(origin + i)
      const b = tradeCenter(origin + i + 1)
      // On the top runway bounce inward to keep the wings inside the clipped grid.
      legs.push({ from: a, to: b, lift: a.y === 0.5 && b.y === 0.5 ? -0.21 : 0.21, duration: 108 })
    }
    fastRate = 108 / 40
  } else {
    // A branch airport can be on the same edge as its destination.
    const control = between(between(from, to, 0.5), { x: 4.5, y: 4.5 }, 0.7)
    legs.push({ from, to, control, lift: 0, duration: 320 })
    fastRate = 320 / 140
  }
  const landing = legs.reduce((sum, leg) => sum + leg.duration, 0)
  return { seat, origin, destination, legs, landing, duration: landing + (reduced ? 0 : 140), fastRate, reduced }
}

export function tradeFrame(plan: TradePlan, elapsed: number) {
  const pose = sampleLegs(plan.legs, elapsed, runwayHeading(plan.origin))
  const pulse = plan.reduced ? 0 : clamp((elapsed - plan.landing) / 140)
  return {
    ...pose,
    scale: plan.reduced ? 1 : pose.scale,
    rotation: plan.reduced ? 0 : turn(pose.rotation, runwayHeading(plan.destination), ease(pulse)),
    elevated: !plan.reduced && elapsed < plan.landing,
    pulse,
    leaving: ease(clamp(elapsed / Math.min(108, plan.landing))),
    arriving: plan.reduced ? pose.t : ease(pulse),
  }
}
