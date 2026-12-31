import { SEATS } from '../types.js';
import { TRADE_RULES_VERSION } from './board.js';
import type { TradeSnapshotEnvelope, TradeState } from './types.js';

/**
 * Serialize local snapshot including rulesVersion, RNG seed/state, full ledger and pending choices.
 */
export function serializeTradeSnapshot(state: TradeState): string {
  const envelope: TradeSnapshotEnvelope = {
    rulesVersion: TRADE_RULES_VERSION,
    savedAtVersion: state.version,
    rngState: state.rngState,
    state,
  };
  return JSON.stringify(envelope);
}

export function isValidTradeState(value: unknown): value is TradeState {
  if (!value || typeof value !== 'object') return false;
  const s = value as Partial<TradeState>;
  if (s.rulesVersion !== TRADE_RULES_VERSION) return false;
  if (typeof s.gameId !== 'string' || typeof s.version !== 'number') return false;
  if (typeof s.round !== 'number' || s.round < 1) return false;
  if (typeof s.rngState !== 'number' || typeof s.rngSeed !== 'number') return false;
  if (!Array.isArray(s.activeSeats) || s.activeSeats.length < 1) return false;
  if (!s.activeSeats.every((seat) => SEATS.includes(seat))) return false;
  if (typeof s.currentSeat !== 'string' || !s.activeSeats.includes(s.currentSeat)) return false;
  const phases = ['roll', 'landing_decision', 'forced_sell', 'duel', 'upgrade', 'finished'];
  if (!phases.includes(s.phase as string)) return false;
  if (!s.players || typeof s.players !== 'object') return false;
  for (const seat of s.activeSeats) {
    const p = s.players[seat];
    if (!p || typeof p.cash !== 'number' || !Number.isInteger(p.cash)) return false;
    if (typeof p.position !== 'number' || p.position < 0 || p.position >= 32) return false;
    if (typeof p.diceDistance !== 'number' || p.diceDistance < 0 || p.diceDistance >= 32) return false;
  }
  if (!s.ownership || typeof s.ownership !== 'object' || Array.isArray(s.ownership)) return false;
  for (const k of Object.keys(s.ownership)) {
    const idx = Number(k);
    const o = s.ownership[k];
    if (!Number.isInteger(idx) || idx < 0 || idx >= 32 || !o) return false;
    if (!s.activeSeats.includes(o.owner) || typeof o.level !== 'number' || o.level < 0 || o.level > 3) return false;
    if (typeof o.paidCost !== 'number' || o.paidCost < 0) return false;
  }
  if (!Array.isArray(s.ledger)) return false;
  if (!s.stats || typeof s.stats !== 'object') return false;
  return true;
}

export function deserializeTradeSnapshot(raw: string): TradeState {
  const parsed: unknown = JSON.parse(raw);
  const maybeEnvelope = parsed as Partial<TradeSnapshotEnvelope> | null;
  if (maybeEnvelope && typeof maybeEnvelope === 'object' && maybeEnvelope.state) {
    if (!isValidTradeState(maybeEnvelope.state)) {
      throw new Error('Invalid trade-2 snapshot');
    }
    return { ...maybeEnvelope.state, rngState: maybeEnvelope.rngState ?? maybeEnvelope.state.rngState };
  }
  if (!isValidTradeState(parsed)) {
    throw new Error('Invalid trade-2 snapshot');
  }
  return parsed;
}
