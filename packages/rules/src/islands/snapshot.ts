import type { Seat } from '../types.js';
import { SEATS } from '../types.js';
import { getActiveSafeGrids } from './board.js';
import type { IslandsState } from './types.js';

export interface IslandsSnapshot extends IslandsState {
  rulesVersion: 'islands-2';
}

export function serializeIslandsSnapshot(state: IslandsState): string {
  return JSON.stringify(state);
}

export function isIslandsState(value: unknown): value is IslandsState {
  if (!value || typeof value !== 'object') return false;
  const s = value as Partial<IslandsState>;
  if (s.rulesVersion !== 'islands-2') return false;
  if (typeof s.gameId !== 'string' || s.gameId.length === 0) return false;
  if (s.mode !== 'express' && s.mode !== 'classic') return false;
  if (!Array.isArray(s.activeSeats) || s.activeSeats.length < 2 || s.activeSeats.length > 4) return false;
  if (!s.activeSeats.every((seat) => SEATS.includes(seat))) return false;
  if (typeof s.version !== 'number' || !Number.isInteger(s.version) || s.version < 1) return false;
  if (typeof s.rollId !== 'number' || !Number.isInteger(s.rollId) || s.rollId < 1) return false;
  if (!Array.isArray(s.planes)) return false;
  if (!s.teams || typeof s.teams !== 'object') return false;
  if (typeof s.currentSeat !== 'string' || !s.activeSeats.includes(s.currentSeat as Seat)) return false;
  if (s.phase !== 'awaiting-roll' && s.phase !== 'awaiting-move' && s.phase !== 'finished') return false;
  if (s.phase === 'awaiting-move' && (s.lastRoll === null || s.lastRoll === undefined)) return false;
  if (s.lastRoll !== null && s.lastRoll !== undefined && (s.lastRoll < 1 || s.lastRoll > 6)) return false;
  for (const seat of SEATS) {
    const t = s.teams[seat];
    if (!t || typeof t.tickets !== 'number' || t.tickets < 0 || t.tickets > 2) return false;
    if (s.mode === 'classic' && t.tickets !== 0) return false;
    if (typeof t.emptyStreak !== 'number' || t.emptyStreak < 0) return false;
  }
  for (const p of s.planes) {
    if (typeof p.progress !== 'number' || !Number.isInteger(p.progress) || p.progress < -1 || p.progress > 57) return false;
    if (!s.activeSeats.includes(p.seat)) return false;
  }
  return true;
}

export function deserializeIslandsSnapshot(raw: string): IslandsState {
  const parsed: unknown = JSON.parse(raw);
  if (!isIslandsState(parsed)) {
    throw new Error('Invalid islands-2 snapshot');
  }
  return parsed;
}

export function withSafeGridsRecomputed(state: IslandsState): IslandsState {
  return { ...state, safeGrids: getActiveSafeGrids(state.activeSeats) };
}
