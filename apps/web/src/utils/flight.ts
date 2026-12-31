export interface Point { x: number; y: number }

export const clamp = (t: number) => Math.max(0, Math.min(1, t))
export const mix = (a: number, b: number, t: number) => a + (b - a) * t
export const ease = (t: number) => t * t * (3 - 2 * t)
export const heading = (a: Point, b: Point) => Math.atan2(b.y - a.y, b.x - a.x) * 180 / Math.PI + 90
export const turn = (a: number, b: number, t: number) => a + ((b - a + 540) % 360 - 180) * t

export function between(a: Point, b: Point, t: number): Point {
  return { x: mix(a.x, b.x, t), y: mix(a.y, b.y, t) }
}

export interface Leg {
  from: Point
  to: Point
  duration: number
  lift: number
  control?: Point
}

function bearing(leg: Leg) {
  return heading(leg.control ?? leg.from, leg.to)
}

export function sampleLegs(legs: Leg[], elapsed: number, initialHeading = 0) {
  let index = 0
  while (index < legs.length - 1 && elapsed >= legs[index]!.duration) {
    elapsed -= legs[index++]!.duration
  }
  const leg = legs[index]!
  const { from, to, control, lift } = leg
  const t = clamp(elapsed / leg.duration)
  const height = Math.sin(Math.PI * t)
  const previous = index ? bearing(legs[index - 1]!) : initialHeading
  // De Casteljau gives both the exact partial curve and its tangent.
  const a = control ? between(from, control, t) : from
  const b = control ? between(control, to, t) : to
  const point = between(a, b, t)
  point.y -= height * lift
  const startHeading = heading(from, control ?? to)
  const tangent = turn(startHeading, heading(a, b), 1)
  const rotation = turn(previous, startHeading, ease(clamp(t * (control ? 5 : 2.4)))) + tangent - startHeading
  const scale = 1 + height * (control ? 0.32 : 0.16)
  const trail = control ? `M ${from.x} ${from.y} Q ${a.x} ${a.y} ${point.x} ${point.y}` : ''
  return { ...point, rotation, scale, trail, t, index }
}
