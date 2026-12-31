import type { Rng } from './types.js';

/**
 * Pure LCG matching the docs: x = (1664525 * x + 1013904223) mod 2^32.
 * Returns the next uint32 state.
 */
export function nextLcgState(x: number): number {
  // Use Math.imul to keep 32-bit multiplication exact in JS numbers.
  return (Math.imul(1664525, x >>> 0) + 1013904223) >>> 0;
}

export function lcgUnit(x: number): number {
  return x >>> 0 === 0 ? 0 : (x >>> 0) / 4294967296;
}

/** Deterministic stateful RNG object (mulberry32-style interface over LCG). */
export function createLcgRng(seed: number): Rng & { getState: () => number; setState: (s: number) => void } {
  let state = seed >>> 0;
  const rng = ((): number => {
    state = nextLcgState(state);
    return state / 4294967296;
  }) as Rng & { getState: () => number; setState: (s: number) => void };
  rng.getState = () => state >>> 0;
  rng.setState = (s: number) => {
    state = s >>> 0;
  };
  return rng;
}

/** Mulberry32 deterministic PRNG for local simulations that want an independent stream. */
export function createMulberry32(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function rollDie(rng: Rng): number {
  return 1 + Math.floor(rng() * 6);
}

export function rollDice2(rng: Rng): [number, number] {
  return [rollDie(rng), rollDie(rng)];
}

export function pickFrom<T>(items: readonly T[], rng: Rng): T {
  if (items.length === 0) throw new Error('pickFrom: empty items');
  const idx = Math.floor(rng() * items.length);
  return items[idx as number] as T;
}
