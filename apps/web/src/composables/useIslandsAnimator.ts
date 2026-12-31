import { coordForProgress, type IslandsEvent, type IslandsState, type PlaneId, type PlaneState, type Seat } from '@ludo/rules'
import { apronSlotCenter, cellCenter, crossSeaBezier, ISLANDS_VIEWBOX } from '../utils/islandsBoardGeometry'
import { between, clamp, ease, mix, sampleLegs, turn, type Leg, type Point } from '../utils/flight'
import { useFlightQueue, type Playback } from './useFlightQueue'

const xy = ({ cx, cy }: { cx: number; cy: number }) => ({ x: cx, y: cy })
const at = (seat: Seat, progress: number) => xy(cellCenter(coordForProgress(seat, progress)))

// Use the same offsets as the static board at both ends of a flight.
export function boardPositions(planes: PlaneState[]) {
  const cells = new Map<string, PlaneState[]>()
  for (const plane of planes) {
    if (plane.progress < 0 || plane.progress >= 57) continue
    const { x, y } = coordForProgress(plane.seat, plane.progress)
    const key = `${x},${y}`
    if (!cells.has(key)) cells.set(key, [])
    cells.get(key)!.push(plane)
  }
  return [...cells.values()].flatMap((list) => {
    const seats = [...new Set(list.map(p => p.seat))].sort()
    return seats.flatMap((seat, i) => {
      const group = list.filter(p => p.seat === seat)
      const base = at(seat, group[0]!.progress)
      const count = group.length
      return group.map((p, j) => {
        const offset = seats.length === 1 ? (j - (count - 1) / 2) * 8.8 : 0
        return {
          planeId: p.id, seat,
          x: base.x + (i - (seats.length - 1) / 2) * 56 + offset,
          y: base.y + offset,
          badge: count > 1 && j === count - 1 ? count : undefined,
          size: count > 1 ? 86 : 102,
        }
      })
    })
  })
}

interface Token extends Point {
  planeId: PlaneId
  seat: Seat
  size: number
  badge?: number
}

export interface IslandsPlan {
  before: IslandsState
  mover: Token
  target: Token
  victims: { origin: Token; slot: Token }[]
  neighbors: { from: Token; to: Token; departing: boolean }[]
  hidden: Set<PlaneId>
  legs: Leg[]
  landing: number
  duration: number
  delivered: boolean
  reduced: boolean
}

export type IslandsFlight = Playback<IslandsPlan>

export function islandsPlan(before: IslandsState, after: IslandsState, events: IslandsEvent[], reduced: boolean): IslandsPlan | null {
  const move = events.find(e => e.type === 'moved')
  if (!move || before.gameId !== after.gameId) return null
  const plane = before.planes.find(p => p.id === move.planeId)
  if (!plane || plane.progress !== move.from) return null
  const { seat, from, to } = move
  const positions = boardPositions(before.planes)
  const slot = (p: PlaneState): Token => ({
    ...apronSlotCenter(p.seat, p.number - 1, before.mode),
    seat: p.seat, planeId: p.id, size: 88, badge: p.number,
  })
  const mover = from === -1 ? slot(plane) : positions.find(p => p.planeId === plane.id)!
  const finalPositions = boardPositions(after.planes)
  const target = finalPositions.find(p => p.planeId === plane.id) ??
    { ...mover, ...at(seat, to), size: 102 }
  const victims = []
  for (const victim of events.find(e => e.type === 'captured')?.victims ?? []) {
    const origin = positions.find(p => p.planeId === victim.planeId)
    const hit = before.planes.find(p => p.id === victim.planeId)
    if (!origin || !hit || hit.progress !== victim.from) return null
    victims.push({ origin, slot: slot(hit) })
  }
  const delivered = events.some(e => e.type === 'delivered' && e.planeId === plane.id)
  const legs: Leg[] = []
  let cursor: Point = mover
  function add(end: Point, duration: number, lift: number, control?: Point) {
    if (cursor.y < 100 && end.y < 100) lift = -lift
    legs.push({ from: cursor, to: end, duration, lift, control })
    cursor = end
  }

  if (reduced) add(target, 90, 0)
  else if (from === -1) add(target, 240, 56)
  else {
    // Rules store segment endpoints. Overshoots (>57) represent a visit to 57
    // followed by one reverse hop per excess pip, never extra steps at center.
    const natural = Math.min(57, move.segments[0]![1]!)
    for (let p = from + 1; p <= natural; p++) add(at(seat, p), 122, 22)
    if (move.bounced) {
      for (let p = 56; p >= to; p--) add(at(seat, p), 122, 22)
    } else if (move.flyoverType === 'cross-sea') {
      const curve = crossSeaBezier(seat)
      cursor = xy(curve.a)
      add(xy(curve.b), 480, 0, xy(curve.q))
    } else if (move.flyoverType === 'jump' || move.flyoverType === 'stop-at-entry') {
      const end = at(seat, to)
      const q = between(cursor, end, 0.5)
      if (Math.abs(end.y - cursor.y) > Math.abs(end.x - cursor.x)) {
        q.x += q.x < ISLANDS_VIEWBOX / 2 ? 160 : -160
      } else {
        q.y += q.y < 180 ? 160 : -160
      }
      add(end, 300, 0, q)
    }
  }
  const landing = legs.reduce((sum, leg) => sum + leg.duration, 0)
  const duration = landing + (reduced ? 0 : victims.length ? 340 : delivered ? 270 : 170)
  const hidden = new Set([plane.id, ...victims.map(v => v.origin.planeId)])
  // Ease the remaining members of a stack into their new slots too.
  const neighbors = []
  for (const origin of positions) {
    if (hidden.has(origin.planeId)) continue
    const end = finalPositions.find(p => p.planeId === origin.planeId)
    if (!end || (origin.x === end.x && origin.y === end.y && origin.size === end.size && origin.badge === end.badge)) continue
    hidden.add(origin.planeId)
    neighbors.push({ from: origin, to: end, departing: Math.hypot(origin.x - mover.x, origin.y - mover.y) < 90 })
  }
  return { before, mover, target, victims, neighbors, hidden, legs, landing, duration, delivered, reduced }
}

export function islandsFrame(plan: IslandsPlan, elapsed: number) {
  const { mover, target, victims, legs, landing, duration, reduced, delivered } = plan
  const pose = sampleLegs(legs, elapsed)
  const settle = reduced ? pose.t : ease(clamp((elapsed - landing) / 150))
  const pulse = reduced ? 0 : clamp((elapsed - landing) / (duration - landing))
  const stamp = delivered ? ease(reduced ? pose.t : pulse) : 0
  const progress = reduced ? pose.t : ease(pulse)
  const planes = victims.map(({ origin, slot }) => {
    const point = between(origin, slot, progress)
    return {
      ...origin, ...point,
      y: point.y + (reduced ? 0 : Math.sin(Math.PI * progress) * (origin.y < 250 ? 155 : -155)),
      size: mix(origin.size, slot.size, progress),
      badge: progress > 0.5 ? slot.badge : origin.badge,
      rotation: reduced ? 0 : 360 * progress,
      scale: reduced ? 1 : 1 + 0.22 * Math.sin(Math.PI * progress),
      elevated: !reduced && progress > 0 && progress < 1,
    }
  })
  for (const { from, to, departing } of plan.neighbors) {
    const t = reduced || !departing ? settle : ease(clamp(elapsed / 120))
    planes.unshift({
      ...from, ...between(from, to, t), size: mix(from.size, to.size, t),
      badge: t > 0.5 ? to.badge : from.badge, rotation: 0, scale: 1, elevated: false,
    })
  }
  planes.push({
    ...mover, ...between(pose, target, reduced ? 0 : settle),
    badge: settle > 0.5 ? target.badge : mover.badge,
    size: mix(mix(mover.size, 102, clamp(elapsed / 120)), target.size, settle),
    rotation: reduced ? 0 : turn(pose.rotation, 0, settle),
    scale: (reduced ? 1 : pose.scale) * (1 - stamp),
    elevated: !reduced && elapsed < landing,
  })
  return { planes, pulse, trail: pose.trail, trailOpacity: 1 - clamp((pose.t - 0.7) / 0.3) }
}

export function useIslandsAnimator() {
  const queue = useFlightQueue<IslandsPlan>()
  function enqueue(before: IslandsState, after: IslandsState, events: IslandsEvent[], complete?: () => void) {
    const plan = islandsPlan(before, after, events, queue.reducedMotion.value)
    if (plan) queue.play(plan, complete)
    else complete?.()
  }
  return { flight: queue.active, enqueue, clear: queue.clear }
}
