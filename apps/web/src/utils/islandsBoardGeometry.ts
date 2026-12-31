import type { Coord, IslandsMode, Seat } from '@ludo/rules'
import { OUTER_RING_COORDS, SEAT_META } from '@ludo/rules'

export const ISLANDS_VIEWBOX = 1500
export const ISLANDS_MARGIN = 12

/**
 * Non-uniform symmetric 15-track layout inside [12..1488]:
 * - indices 0..5  (outer arms): 90 each  (540 total)
 * - indices 6..8  (cross lanes): 132 each (396 total, +32% bigger track & home lanes)
 * - indices 9..14 (outer arms): 90 each  (540 total)
 * Total: 12 + 540 + 396 + 540 + 12 = 1500
 */
const BAND_SIZES = [90, 90, 90, 90, 90, 90, 132, 132, 132, 90, 90, 90, 90, 90, 90] as const

const BAND_STARTS: number[] = []
{
  let acc = ISLANDS_MARGIN
  for (let i = 0; i < BAND_SIZES.length; i++) {
    BAND_STARTS.push(acc)
    acc += BAND_SIZES[i]!
  }
}

export interface SvgCellRect {
  x: number
  y: number
  w: number
  h: number
  cx: number
  cy: number
}

export function cellRect(coord: Coord): SvgCellRect {
  const ix = Math.max(0, Math.min(14, Math.round(coord.x)))
  const iy = Math.max(0, Math.min(14, Math.round(coord.y)))
  const x = BAND_STARTS[ix]!
  const y = BAND_STARTS[iy]!
  const w = BAND_SIZES[ix]!
  const h = BAND_SIZES[iy]!
  return { x, y, w, h, cx: x + w / 2, cy: y + h / 2 }
}

export function cellCenter(coord: Coord): { cx: number; cy: number } {
  const r = cellRect(coord)
  return { cx: r.cx, cy: r.cy }
}

/**
 * Compact corner apron geometry tucked toward the outer corners
 * (~57% smaller visual footprint than the old 484×484 islands,
 * giving generous sea breathing room around the enlarged track).
 */
export const APRON_WIDTH = 316
export const APRON_HEIGHT = 286

export const APRON_CENTERS: Record<Seat, { cx: number; cy: number }> = {
  A: { cx: 196, cy: 190 },
  B: { cx: 1304, cy: 190 },
  C: { cx: 1304, cy: 1310 },
  D: { cx: 196, cy: 1310 },
}

const EXPRESS_APRON_OFFSETS = [
  { dx: -68, dy: 26 },
  { dx: 68, dy: 26 },
] as const

const CLASSIC_APRON_OFFSETS = [
  { dx: -68, dy: -18 },
  { dx: 68, dy: -18 },
  { dx: -68, dy: 68 },
  { dx: 68, dy: 68 },
] as const

export function apronSlotCenter(
  seat: Seat,
  slotIndex: number,
  mode: IslandsMode,
): { x: number; y: number } {
  const base = APRON_CENTERS[seat]
  const table = mode === 'express' ? EXPRESS_APRON_OFFSETS : CLASSIC_APRON_OFFSETS
  const off = table[((slotIndex % table.length) + table.length) % table.length]!
  return { x: base.cx + off.dx, y: base.cy + off.dy }
}

export function crossSeaBezier(seat: Seat): {
  a: { cx: number; cy: number }
  b: { cx: number; cy: number }
  q: { cx: number; cy: number }
  d: string
  labelX: number
  labelY: number
} {
  const meta = SEAT_META[seat]
  const a = cellCenter(OUTER_RING_COORDS[meta.crossSeaEntry]!)
  const b = cellCenter(OUTER_RING_COORDS[meta.crossSeaExit]!)
  const mx = (a.cx + b.cx) / 2
  const my = (a.cy + b.cy) / 2
  const qx = mx + (750 - mx) * 0.62
  const qy = my + (750 - my) * 0.62
  return {
    a,
    b,
    q: { cx: qx, cy: qy },
    d: `M ${a.cx} ${a.cy} Q ${qx} ${qy} ${b.cx} ${b.cy}`,
    labelX: mx + (qx - mx) * 0.5,
    labelY: my + (qy - my) * 0.5,
  }
}
