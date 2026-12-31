import type { Coord, Seat } from '../types.js';
import { SEATS, seatIndex } from '../types.js';

export const ISLANDS_RULES_VERSION = 'islands-2' as const;

/** Absolute outer ring 52 cells (g = 0..51). Matches docs/02 ASCII grid exactly. */
export const OUTER_RING_COORDS: readonly Coord[] = [
  { x: 1, y: 6 }, // 00 A start
  { x: 2, y: 6 }, // 01
  { x: 3, y: 6 }, // 02
  { x: 4, y: 6 }, // 03
  { x: 5, y: 6 }, // 04
  { x: 6, y: 5 }, // 05 (diagonal 04 -> 05)
  { x: 6, y: 4 }, // 06
  { x: 6, y: 3 }, // 07
  { x: 6, y: 2 }, // 08
  { x: 6, y: 1 }, // 09
  { x: 6, y: 0 }, // 10
  { x: 7, y: 0 }, // 11
  { x: 8, y: 0 }, // 12
  { x: 8, y: 1 }, // 13 B start
  { x: 8, y: 2 }, // 14
  { x: 8, y: 3 }, // 15
  { x: 8, y: 4 }, // 16
  { x: 8, y: 5 }, // 17
  { x: 9, y: 6 }, // 18 (diagonal 17 -> 18)
  { x: 10, y: 6 }, // 19
  { x: 11, y: 6 }, // 20 A cross-sea entry
  { x: 12, y: 6 }, // 21
  { x: 13, y: 6 }, // 22
  { x: 14, y: 6 }, // 23
  { x: 14, y: 7 }, // 24
  { x: 14, y: 8 }, // 25
  { x: 13, y: 8 }, // 26 C start
  { x: 12, y: 8 }, // 27
  { x: 11, y: 8 }, // 28
  { x: 10, y: 8 }, // 29
  { x: 9, y: 8 }, // 30
  { x: 8, y: 9 }, // 31 (diagonal 30 -> 31)
  { x: 8, y: 10 }, // 32 A cross-sea exit
  { x: 8, y: 11 }, // 33
  { x: 8, y: 12 }, // 34
  { x: 8, y: 13 }, // 35
  { x: 8, y: 14 }, // 36
  { x: 7, y: 14 }, // 37
  { x: 6, y: 14 }, // 38
  { x: 6, y: 13 }, // 39 D start
  { x: 6, y: 12 }, // 40
  { x: 6, y: 11 }, // 41
  { x: 6, y: 10 }, // 42
  { x: 6, y: 9 }, // 43
  { x: 5, y: 8 }, // 44 (diagonal 43 -> 44)
  { x: 4, y: 8 }, // 45
  { x: 3, y: 8 }, // 46
  { x: 2, y: 8 }, // 47
  { x: 1, y: 8 }, // 48
  { x: 0, y: 8 }, // 49
  { x: 0, y: 7 }, // 50
  { x: 0, y: 6 }, // 51
];

export const CENTER_POST_OFFICE: Coord = { x: 7, y: 7 };

/** Home stretch A1..A6, B1..B6, C1..C6, D1..D6 (ordered by lane index 1..6). */
export const HOME_LANE_COORDS: Record<Seat, readonly Coord[]> = {
  A: [
    { x: 1, y: 7 },
    { x: 2, y: 7 },
    { x: 3, y: 7 },
    { x: 4, y: 7 },
    { x: 5, y: 7 },
    { x: 6, y: 7 },
  ],
  B: [
    { x: 7, y: 1 },
    { x: 7, y: 2 },
    { x: 7, y: 3 },
    { x: 7, y: 4 },
    { x: 7, y: 5 },
    { x: 7, y: 6 },
  ],
  C: [
    { x: 13, y: 7 },
    { x: 12, y: 7 },
    { x: 11, y: 7 },
    { x: 10, y: 7 },
    { x: 9, y: 7 },
    { x: 8, y: 7 },
  ],
  D: [
    { x: 7, y: 13 },
    { x: 7, y: 12 },
    { x: 7, y: 11 },
    { x: 7, y: 10 },
    { x: 7, y: 9 },
    { x: 7, y: 8 },
  ],
};

/** Apron / hangar anchor coordinate per seat (clockwise from top-left: A, B, C, D). */
export const APRON_COORDS: Record<Seat, Coord> = {
  A: { x: 2, y: 2 },
  B: { x: 12, y: 2 },
  C: { x: 12, y: 12 },
  D: { x: 2, y: 12 },
};

export interface SeatMeta {
  seat: Seat;
  index: number;
  colorName: string;
  colorKey: 'red' | 'blue' | 'yellow' | 'cyan';
  colorHex: string;
  islandName: string;
  squadronName: string;
  callsign: string;
  startGrid: number;
  crossSeaEntry: number;
  crossSeaExit: number;
  lastOuterGrid: number;
  quote: string;
  shapeMark: string;
}

export const SEAT_META: Record<Seat, SeatMeta> = {
  A: {
    seat: 'A',
    index: 0,
    colorName: '红',
    colorKey: 'red',
    colorHex: '#D94B42',
    islandName: '珊瑚湾',
    squadronName: '海鸥号',
    callsign: '海鸥',
    startGrid: 0,
    crossSeaEntry: 20,
    crossSeaExit: 32,
    lastOuterGrid: 50,
    quote: '快到啦，窗边见！',
    shapeMark: 'circle',
  },
  B: {
    seat: 'B',
    index: 1,
    colorName: '蓝',
    colorKey: 'blue',
    colorHex: '#2872BF',
    islandName: '灯塔屿',
    squadronName: '雨燕号',
    callsign: '雨燕',
    startGrid: 13,
    crossSeaEntry: 33,
    crossSeaExit: 45,
    lastOuterGrid: 11,
    quote: '穿过云层就是灯塔。',
    shapeMark: 'triangle',
  },
  C: {
    seat: 'C',
    index: 2,
    colorName: '黄',
    colorKey: 'yellow',
    colorHex: '#F2BB38',
    islandName: '柠檬港',
    squadronName: '蜂鸟号',
    callsign: '蜂鸟',
    startGrid: 26,
    crossSeaEntry: 46,
    crossSeaExit: 6,
    lastOuterGrid: 24,
    quote: '这封信带着果香。',
    shapeMark: 'diamond',
  },
  D: {
    seat: 'D',
    index: 3,
    colorName: '青',
    colorKey: 'cyan',
    colorHex: '#168674',
    islandName: '松针岛',
    squadronName: '信天翁号',
    callsign: '信天翁',
    startGrid: 39,
    crossSeaEntry: 7,
    crossSeaExit: 19,
    lastOuterGrid: 37,
    quote: '海面平静，适合远航。',
    shapeMark: 'square',
  },
};

export type IslandsMode = 'express' | 'classic';

export type ProgressKind = 'apron' | 'outer' | 'home-lane' | 'delivered';

export function enabledSeatsForCount(count: number): Seat[] {
  if (count === 2) return ['A', 'C'];
  if (count === 3) return ['A', 'B', 'C'];
  if (count === 4) return ['A', 'B', 'C', 'D'];
  throw new Error(`Unsupported player count: ${count} (expected 2, 3 or 4)`);
}

export function getActiveSafeGrids(playerCountOrSeats: number | readonly Seat[]): number[] {
  const count = typeof playerCountOrSeats === 'number' ? playerCountOrSeats : playerCountOrSeats.length;
  if (count === 2) return [0, 26];
  return [0, 13, 26, 39];
}

export function isSafeGrid(grid: number, playerCountOrSeats: number | readonly Seat[]): boolean {
  return getActiveSafeGrids(playerCountOrSeats).includes(((grid % 52) + 52) % 52);
}

export function isSafeProgress(seat: Seat, p: number, playerCountOrSeats: number | readonly Seat[]): boolean {
  if (p < 0 || p > 50) return false;
  return isSafeGrid(absoluteGrid(seat, p), playerCountOrSeats);
}

/** Relative progress p -> absolute outer grid (only meaningful for 0 <= p <= 50). */
export function absoluteGrid(seat: Seat, p: number): number {
  return (13 * seatIndex(seat) + p) % 52;
}

export function outerGridColorIndex(grid: number): 0 | 1 | 2 | 3 {
  return (((grid % 4) + 4) % 4) as 0 | 1 | 2 | 3;
}

export function progressKind(p: number): ProgressKind {
  if (p === -1) return 'apron';
  if (p >= 0 && p <= 50) return 'outer';
  if (p >= 51 && p <= 56) return 'home-lane';
  return 'delivered';
}

/** Map relative progress to board coordinates. */
export function coordForProgress(seat: Seat, p: number): Coord {
  if (p === -1) return APRON_COORDS[seat];
  if (p >= 0 && p <= 50) {
    const c = OUTER_RING_COORDS[absoluteGrid(seat, p)] as Coord;
    return { x: c.x, y: c.y };
  }
  if (p >= 51 && p <= 56) {
    const c = HOME_LANE_COORDS[seat][p - 51] as Coord;
    return { x: c.x, y: c.y };
  }
  return { x: CENTER_POST_OFFICE.x, y: CENTER_POST_OFFICE.y };
}

/** Cross-sea exit for a relative progress p (20 -> 32). */
export function crossSeaExitProgress(p: number): number {
  return p + 12;
}

/** Cross-sea entry is p20 in relative progress; absolute grid for seat is startGrid + 20. */
export const CROSS_SEA_ENTRY_PROGRESS = 20;

/** Relative progress values whose natural landing jumps +4 once. p16 jumps to p20 and stops. */
export const JUMP_NATURAL_LANDINGS: ReadonlySet<number> = new Set([
  4, 8, 12, 16, 24, 28, 32, 36, 40, 44,
]);

/** Clockwise rotation helper (x, y) -> (14 - y, x). */
export function rotate90(c: Coord): Coord {
  return { x: 14 - c.y, y: c.x };
}

export function allSeats(): readonly Seat[] {
  return SEATS;
}
