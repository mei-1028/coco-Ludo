import type { Rng, Seat } from '../types.js';
import {
  AIRPORT_TOTAL_COST,
  AI_RESERVE_CASH,
  AI_UPGRADE_LAST_ROUND,
  AI_UPGRADE_MIN_CASH,
  getTradeCell,
  MAX_PROPERTY_LEVEL,
  UPGRADE_COST,
} from './board.js';
import {
  applyTradeForcedSell,
  applyTradeLandingChoice,
  applyTradeUpgrade,
  canTradeSnatch,
  computeDuelHint,
  getOwnedCells,
  resolveTradeDuel,
  rollTradeDice,
  seatRelativeOffset,
  TradeRuleError,
} from './engine.js';
import type { TradeActionOptions } from './engine.js';
import type { TradeAiOptions, TradeLandingChoice, TradeRoute, TradeState } from './types.js';

/**
 * Choose landing choice per doc 07 §5 baseline strategy:
 * - Buy / snatch / airport-buy must leave >= 25 (2.5万) cash (airport includes fee).
 * - When jump available: prefer snatch (if affordable & leaves reserve), else cargo, else stay.
 */
export function decideTradeLandingChoice(state: TradeState): TradeLandingChoice {
  const seat = state.currentSeat;
  const cash = state.players[seat].cash;
  const kind = state.pendingDecisionKind;
  const landCellIndex = state.lastLandingCell ?? state.players[seat].position;
  const cell = getTradeCell(landCellIndex);

  if (kind === 'buy-property') {
    if (cash - cell.price >= AI_RESERVE_CASH) return 'buy';
    return 'pass';
  }
  if (kind === 'buy-airport') {
    if (cash - AIRPORT_TOTAL_COST >= AI_RESERVE_CASH) return 'airport-buy';
    return 'stay';
  }
  if (kind === 'jump-chain') {
    const snatch = canTradeSnatch(state, seat, landCellIndex);
    if (snatch.ok && cash - snatch.price >= AI_RESERVE_CASH) return 'snatch';
    return 'cargo';
  }
  return 'pass';
}

/** Sort candidate owned deeds by upgrade priority: lowest level first, ties by forward offset from own start. */
export function sortUpgradeCandidates(state: TradeState, seat: Seat): number[] {
  return getOwnedCells(state, seat)
    .filter((idx) => {
      const o = state.ownership[String(idx)];
      return o !== undefined && o.level < MAX_PROPERTY_LEVEL;
    })
    .sort((a, b) => {
      const la = state.ownership[String(a)]?.level ?? 0;
      const lb = state.ownership[String(b)]?.level ?? 0;
      if (la !== lb) return la - lb;
      return seatRelativeOffset(seat, a) - seatRelativeOffset(seat, b);
    });
}

/**
 * Forced-sell priority per doc 07 §5: smallest clockwise offset from own start first.
 */
export function sortForcedSellCandidates(state: TradeState, seat: Seat): number[] {
  return getOwnedCells(state, seat).sort((a, b) => seatRelativeOffset(seat, a) - seatRelativeOffset(seat, b));
}

/**
 * Choose duel route(s) for AI:
 * - baseline: independent uniform 50/50; draw visitor first then defender (consumes 2 rng draws).
 * - hint variant: public preference parity (odd offset -> passenger 65%, even -> cargo 65%), still consumes 2 draws.
 */
export function decideTradeDuelChoices(
  state: TradeState,
  rng: Rng,
  options: TradeAiOptions = {},
): { visitor: TradeRoute; defender: TradeRoute; hint: TradeRoute | null } {
  const visitor = state.currentSeat;
  const defender = state.pendingDuelOpponent ?? seatNextFallback(state, visitor);
  const variant = options.variant ?? 'baseline';
  let hint: TradeRoute | null = null;

  if (variant === 'hint') {
    hint = computeDuelHint(visitor, state.players[visitor].position);
    const u1 = rng();
    const visitorChoice: TradeRoute = u1 < 0.65 ? hint : hint === 'passenger' ? 'cargo' : 'passenger';
    const u2 = rng();
    const defenderChoice: TradeRoute = u2 < 0.5 ? 'passenger' : 'cargo';
    return { visitor: visitorChoice, defender: defenderChoice, hint };
  }

  const u1 = rng();
  const visitorChoice: TradeRoute = u1 < 0.5 ? 'passenger' : 'cargo';
  const u2 = rng();
  const defenderChoice: TradeRoute = options.defenderChoice ?? (u2 < 0.5 ? 'passenger' : 'cargo');
  return { visitor: visitorChoice, defender: defenderChoice, hint };
}

function seatNextFallback(state: TradeState, current: Seat): Seat {
  const idx = state.activeSeats.indexOf(current);
  return state.activeSeats[(idx + 1) % state.activeSeats.length] as Seat;
}

/**
 * Advance the game by exactly one atomic AI step appropriate for `state.phase`.
 * Mutates nothing (pure); uses `rng` for dice and duel draws, falling back to state.rngState if omitted.
 */
export function decideTradeAiStep(state: TradeState, rng: Rng, options: TradeAiOptions = {}): TradeState {
  if (state.phase === 'finished') return state;
  const opts: TradeActionOptions = { rng };
  const seat = state.currentSeat;

  try {
    if (state.phase === 'roll') {
      if (options.dice) return rollTradeDice(state, options.dice[0], options.dice[1], opts);
      const d1 = 1 + Math.floor(rng() * 6);
      const d2 = 1 + Math.floor(rng() * 6);
      return rollTradeDice(state, d1, d2, opts);
    }

    if (state.phase === 'landing_decision') {
      const choice = decideTradeLandingChoice(state);
      return applyTradeLandingChoice(state, choice, opts);
    }

    if (state.phase === 'forced_sell') {
      const candidates = sortForcedSellCandidates(state, seat);
      const first = candidates[0];
      if (first === undefined) return applyTradeLandingChoice(state, 'pass', opts);
      return applyTradeForcedSell(state, first, opts);
    }

    if (state.phase === 'duel') {
      const choices = decideTradeDuelChoices(state, rng, options);
      return resolveTradeDuel(state, choices.visitor, choices.defender, opts);
    }

    if (state.phase === 'upgrade') {
      if (state.round <= AI_UPGRADE_LAST_ROUND && state.players[seat].cash >= AI_UPGRADE_MIN_CASH) {
        const candidates = sortUpgradeCandidates(state, seat);
        const target = candidates[0];
        if (target !== undefined && state.players[seat].cash >= UPGRADE_COST) {
          return applyTradeUpgrade(state, target, opts);
        }
      }
      return applyTradeUpgrade(state, null, opts);
    }
  } catch (err) {
    if (err instanceof TradeRuleError && err.code === 'INSUFFICIENT_CASH') {
      // Defensive fallback: never loop on insufficient cash in AI path.
      if (state.phase === 'landing_decision') {
        const kind = state.pendingDecisionKind;
        return applyTradeLandingChoice(state, kind === 'jump-chain' ? 'cargo' : 'pass', opts);
      }
      if (state.phase === 'upgrade') return applyTradeUpgrade(state, null, opts);
    }
    throw err;
  }

  return state;
}

/**
 * Run an entire game of AI players until completion.
 * Returns final state and number of atomic steps taken.
 */
export function simulateTradeAiGame(
  state: TradeState,
  rng: Rng,
  options: TradeAiOptions & { maxSteps?: number } = {},
): { state: TradeState; steps: number } {
  let cur = state;
  const maxSteps = options.maxSteps ?? 50_000;
  let steps = 0;
  while (cur.phase !== 'finished' && steps < maxSteps) {
    const next = decideTradeAiStep(cur, rng, options);
    if (next === cur || next.version === cur.version) {
      throw new Error(`AI step made no progress in phase ${cur.phase}`);
    }
    cur = next;
    steps++;
  }
  if (cur.phase !== 'finished') throw new Error('Trade AI simulation exceeded maxSteps');
  return { state: cur, steps };
}
