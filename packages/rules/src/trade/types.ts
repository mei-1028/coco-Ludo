import type { Rng, Seat } from '../types.js';

export type TradePhase =
  | 'roll'
  | 'landing_decision'
  | 'forced_sell'
  | 'duel'
  | 'upgrade'
  | 'finished';

export type TradeRoute = 'passenger' | 'cargo';

export type TradeLandingChoice = 'buy' | 'pass' | 'stay' | 'cargo' | 'snatch' | 'airport-buy';

export type PendingDecisionKind = 'buy-property' | 'buy-airport' | 'jump-chain' | null;

export interface TradeOwnership {
  owner: Seat;
  level: number; // 0..3
  /** Actual paid land price + paid upgrade fees in thousand-yuan (no free bookkeeping). */
  paidCost: number;
}

export interface TradeDuelRecord {
  round: number;
  cellIndex: number;
  visitor: Seat;
  defender: Seat;
  visitorChoice: TradeRoute;
  defenderChoice: TradeRoute;
  winner: 'visitor' | 'defender';
  reward: number;
}

export interface TradePlayerState {
  seat: Seat;
  cash: number; // integer thousand-yuan, may be negative only transiently during forced_sell
  position: number; // 0..31
  /** Residual dice distance since last paid lap (0..31 after roll settlement). */
  diceDistance: number;
  /** S % 32 remainder (equals diceDistance after each roll settlement). */
  diceRemainder: number;
  /** Total cumulative raw dice sum S (never reduced by lap payout or transitions). */
  totalDiceDistance: number;
  /** Total lap incomes received (equals floor(diceDistance / 32) unless starting offset). */
  lapIncomeCount: number;
  /** Restructure count (破产重组次数). */
  restructures: number;
  /** Number of duels won by this player. */
  duelWins: number;
}

export type LedgerEntryType =
  | 'init'
  | 'lap-income'
  | 'contract-income'
  | 'buy-land'
  | 'airport-fee'
  | 'airport-land'
  | 'jump-cargo'
  | 'jump-snatch'
  | 'rent-paid'
  | 'rent-received'
  | 'duel-order'
  | 'upgrade'
  | 'forced-sell'
  | 'restructure-bank';

export interface TradeLedgerEntry {
  seq: number;
  round: number;
  seat: Seat;
  type: LedgerEntryType;
  /** Signed delta in thousand-yuan for this seat. */
  amount: number;
  cashAfter: number;
  netWorthAfter: number;
  detail?: string;
}

export interface TradeGameStats {
  lapIncomes: number;
  airportTransfers: number;
  jumps: number;
  jumpSnatches: number;
  jumpCargo: number;
  landPurchases: number; // includes jump snatch & airport land purchases
  upgrades: number;
  levelThreeUpgrades: number;
  duels: number;
  forcedSells: number;
  restructures: number;
}

export interface TradeState {
  rulesVersion: 'trade-2';
  gameId: string;
  version: number;
  /** Current round number (1..maxRounds). */
  round: number;
  maxRounds: number;
  targetNetWorth: number;
  rngSeed: number;
  /** Recently processed requestIds for idempotent retries (returns previous state unchanged). */
  processedRequestIds: string[];
  activeSeats: Seat[];
  currentSeat: Seat;
  phase: TradePhase;
  players: Record<Seat, TradePlayerState>;
  /** Property ownership keyed by cell index (string keys in JSON). */
  ownership: Record<string, TradeOwnership>;
  lastDice: [number, number] | null;
  /** Cell where dice movement naturally landed this turn. */
  lastLandingCell: number | null;
  pendingDecisionKind: PendingDecisionKind;
  /** Seat of the first opponent in turn order standing on natural-landing property cell, or null. */
  pendingDuelOpponent: Seat | null;
  /** Natural landing cell for the pending duel (duel resolves on original cell even after jump). */
  pendingDuelCell: number | null;
  /** Public AI hint published before the duel choice (if hint variant active). */
  pendingDuelHint: TradeRoute | null;
  /** Seats that have completed their turn in the current round. */
  actedSeatsInRound: Seat[];
  upgradeUsedThisTurn: boolean;
  duelHistory: TradeDuelRecord[];
  ledger: TradeLedgerEntry[];
  /** Next ledger sequence number. */
  ledgerSeq: number;
  /** Serializable PRNG state (LCG uint32) for local replay / resume without re-rolling. */
  rngState: number;
  winner: Seat | null;
  /** Ranked seats from best to worst when finished (or [] while running). */
  rankings: Seat[];
  /** Net worth snapshot at game end. */
  finalNetWorth: Partial<Record<Seat, number>>;
  stats: TradeGameStats;
}

export type TradeAiDecision =
  | { type: 'roll'; d1: number; d2: number }
  | { type: 'landing'; choice: TradeLandingChoice }
  | { type: 'duel'; choice: TradeRoute; defenderChoice?: TradeRoute }
  | { type: 'forced-sell'; cellIndex: number }
  | { type: 'upgrade'; cellIndex: number | null };

export interface TradeAiOptions {
  /** 'baseline' = 50/50 duel; 'hint' = public parity preference with 65%/35% draw. */
  variant?: 'baseline' | 'hint';
  /** Force predetermined dice in roll phase (useful for tests/replays). */
  dice?: [number, number];
  /** Explicit defender choice when resolving AI vs AI duels. */
  defenderChoice?: TradeRoute;
  /** Timeout handling always uses AI logic. */
  isTimeout?: boolean;
}

export interface TradeSnapshotEnvelope {
  rulesVersion: 'trade-2';
  savedAtVersion: number;
  rngState: number;
  state: TradeState;
}

export type { Rng };
