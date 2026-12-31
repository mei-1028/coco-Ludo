export type Seat = 'A' | 'B' | 'C' | 'D';

export const SEATS: readonly Seat[] = ['A', 'B', 'C', 'D'];

export type RulesVersion = 'islands-2' | 'trade-2';

export interface Coord {
  x: number;
  y: number;
}

/** Random source returning a float in [0, 1). Must be injected by the caller. */
export type Rng = () => number;

export function seatIndex(seat: Seat): number {
  return seat === 'A' ? 0 : seat === 'B' ? 1 : seat === 'C' ? 2 : 3;
}

export function isSeat(value: unknown): value is Seat {
  return value === 'A' || value === 'B' || value === 'C' || value === 'D';
}

export function nextSeatInOrder(seat: Seat, activeSeats: readonly Seat[]): Seat {
  const idx = SEATS.indexOf(seat);
  for (let step = 1; step <= 4; step++) {
    const candidate = SEATS[(idx + step) % 4] as Seat;
    if (activeSeats.includes(candidate)) return candidate;
  }
  return seat;
}
